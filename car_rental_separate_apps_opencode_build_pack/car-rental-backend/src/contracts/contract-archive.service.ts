import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import { PDFDocument, PDFFont, StandardFonts, rgb } from 'pdf-lib';
import { StorageProvider } from '../uploads/storage.provider';
import { EsignGateway, EsignSigner } from './esign.provider';

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Stable JSON: object keys are sorted so the document hash is deterministic. */
function canonicalize(value: any): any {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.keys(value)
      .sort()
      .reduce((out: Record<string, any>, key) => {
        if (value[key] !== undefined) out[key] = canonicalize(value[key]);
        return out;
      }, {});
  }
  return value;
}

function stableJson(value: any): string {
  return JSON.stringify(canonicalize(value));
}

function ascii(value: any): string {
  return String(value ?? '').replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '?'); // eslint-disable-line no-control-regex -- tab/LF/CR are intentionally preserved in archived contract text
}

function signatureImage(dataUrl: string): { mime: 'png' | 'jpeg'; bytes: Buffer } | null {
  const match = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(dataUrl || ''));
  if (!match) return null;
  const mime = match[1].toLowerCase() === 'png' ? 'png' : 'jpeg';
  const bytes = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  return bytes.length ? { mime, bytes } : null;
}

function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

export type ContractSignerRole = EsignSigner['role'];

export interface ContractSigningContext {
  companyId: string;
  booking: any;
  company?: any;
  customer?: any;
  vehicle?: any;
  driver?: any;
  role: ContractSignerRole;
  signer: EsignSigner;
  signatureDataUrl: string;
  ip?: string;
  userAgent?: string;
}

export interface ContractArchiveRecord {
  version: number;
  fileRef: string;
  sha256: string;
  size: number;
  mime: string;
  archivedAt: string;
  documentHash: string;
  signatureHashes: string[];
  provider: string;
  envelopeId: string;
  signerRole: string;
  immutable: true;
}

export interface ContractFinalizeResult {
  contract: any;
  archive: ContractArchiveRecord;
  created: boolean;
}

@Injectable()
export class ContractArchiveService {
  constructor(
    private readonly storage: StorageProvider,
    private readonly esign: EsignGateway,
  ) {}

  private termsVersion(): string {
    return String(process.env.CONTRACT_TERMS_VERSION || 'v1.0.2-standard');
  }

  private normalizeSignatures(existing: any): Record<string, any> {
    if (existing?.signatures && !Array.isArray(existing.signatures) && typeof existing.signatures === 'object') {
      return { ...existing.signatures };
    }
    return {};
  }

  private previousArchives(existing: any): ContractArchiveRecord[] {
    if (Array.isArray(existing?.archiveVersions) && existing.archiveVersions.length) {
      return existing.archiveVersions;
    }
    return existing?.archive ? [existing.archive] : [];
  }

  private contractNumber(booking: any, existing: any): string {
    return String(existing?.contractNumber || `CNT-${booking.bookingNumber}`);
  }

  private basePayload(input: ContractSigningContext, contractNumber: string, previousSignatureHashes: string[]) {
    const b = input.booking || {};
    return {
      schema: 'vedasynk.rental-contract.v1',
      contractNumber,
      companyId: input.companyId,
      branchId: b.branchId ?? null,
      booking: {
        id: String(b._id ?? ''),
        bookingNumber: b.bookingNumber,
        bookingType: b.bookingType,
        status: b.status,
        scheduledAt: b.scheduledAt ? new Date(b.scheduledAt).toISOString() : null,
        estimatedHours: b.estimatedHours ?? null,
        trip: b.trip ?? {},
        stops: b.stops ?? [],
        pricingSnapshot: b.pricingSnapshot ?? {},
        depositAmount: b.depositAmount ?? 0,
      },
      company: {
        name: input.company?.companyName ?? input.company?.name ?? 'Rental Company',
        address: input.company?.address ?? '',
        contactEmail: input.company?.contactEmail ?? '',
        contactPhone: input.company?.contactPhone ?? '',
        taxId: input.company?.taxId ?? '',
      },
      customer: {
        id: input.customer?._id ? String(input.customer._id) : b.customerId ? String(b.customerId) : null,
        name: input.customer?.name ?? b.customer?.name ?? '',
        phone: input.customer?.phone ?? b.customer?.phone ?? '',
        email: input.customer?.email ?? b.customer?.email ?? '',
        address: input.customer?.address ?? b.customer?.address ?? '',
      },
      vehicle: input.vehicle
        ? {
            id: String(input.vehicle._id ?? b.vehicleId ?? ''),
            registrationNumber: input.vehicle.registrationNumber ?? '',
            make: input.vehicle.make ?? '',
            model: input.vehicle.model ?? '',
            variant: input.vehicle.variant ?? '',
            fuelType: input.vehicle.fuelType ?? '',
            transmission: input.vehicle.transmission ?? '',
          }
        : null,
      driver: input.driver
        ? {
            id: String(input.driver._id ?? b.driverId ?? ''),
            name: input.driver.name ?? '',
            phone: input.driver.phone ?? '',
            licenseType: input.driver.licenseType ?? '',
            licenseExpiry: input.driver.licenseExpiry
              ? new Date(input.driver.licenseExpiry).toISOString()
              : null,
          }
        : null,
      termsVersion: this.termsVersion(),
      previousSignatureHashes: previousSignatureHashes.sort(),
    };
  }

  private roleLabel(role: string): string {
    if (role === 'customer') return 'Customer / Hirer';
    if (role === 'driver') return 'Driver / Operator';
    return 'Authorised Staff / Lessor';
  }

  private async buildPdf(
    input: ContractSigningContext,
    contractNumber: string,
    signatures: Record<string, any>,
    documentHash: string,
    version: number,
  ): Promise<Uint8Array> {
    const pdf = await PDFDocument.create();
    const regular = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const width = 595.28;
    const height = 841.89;
    const margin = 48;
    const maxWidth = width - margin * 2;
    let page = pdf.addPage([width, height]);
    let y = height - 58;

    const ensure = (needed: number) => {
      if (y - needed < 58) {
        page = pdf.addPage([width, height]);
        y = height - 58;
      }
    };

    const wrap = (text: string, font: PDFFont, size: number): string[] => {
      const lines: string[] = [];
      for (const paragraph of ascii(text).split(/\r?\n/)) {
        const words = paragraph.split(/\s+/).filter(Boolean);
        if (!words.length) {
          lines.push('');
          continue;
        }
        let line = '';
        for (const word of words) {
          const candidate = line ? `${line} ${word}` : word;
          if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
            line = candidate;
          } else {
            if (line) lines.push(line);
            line = word;
          }
        }
        if (line) lines.push(line);
      }
      return lines;
    };

    const text = (
      value: any,
      opts: { size?: number; bold?: boolean; color?: [number, number, number]; indent?: number } = {},
    ) => {
      const size = opts.size ?? 9.5;
      const font = opts.bold ? bold : regular;
      const indent = opts.indent ?? 0;
      const lines = wrap(String(value ?? ''), font, size);
      for (const line of lines) {
        ensure(size + 5);
        page.drawText(line, {
          x: margin + indent,
          y,
          size,
          font,
          color: opts.color ? rgb(...opts.color) : rgb(0.08, 0.1, 0.12),
        });
        y -= size + 4.2;
      }
    };

    const rule = () => {
      ensure(10);
      page.drawLine({
        start: { x: margin, y },
        end: { x: width - margin, y },
        thickness: 0.6,
        color: rgb(0.72, 0.78, 0.76),
      });
      y -= 13;
    };

    const label = (name: string, value: any) => {
      text(`${name}: ${value ?? '-'}`, { size: 9.5 });
    };

    const b = input.booking || {};
    const companyName = input.company?.companyName || input.company?.name || 'Rental Company';
    text(companyName, { size: 16, bold: true, color: [0.05, 0.32, 0.26] });
    text(input.company?.address || '', { size: 8.5, color: [0.32, 0.38, 0.36] });
    text(
      [input.company?.contactEmail, input.company?.contactPhone].filter(Boolean).join('  |  '),
      { size: 8.5, color: [0.32, 0.38, 0.36] },
    );
    y -= 6;
    rule();
    text('VEHICLE RENTAL AGREEMENT', { size: 15, bold: true });
    text(`Contract ${contractNumber}  |  Booking ${b.bookingNumber || '-'}  |  Archive v${version}`, {
      size: 9,
      color: [0.28, 0.34, 0.32],
    });
    y -= 4;

    text('1. Parties', { size: 11, bold: true, color: [0.05, 0.32, 0.26] });
    label('Lessor', companyName);
    label('Customer / Hirer', input.customer?.name || b.customer?.name || '-');
    label('Customer phone', input.customer?.phone || b.customer?.phone || '-');
    label('Customer email', input.customer?.email || b.customer?.email || '-');
    label('Customer address', input.customer?.address || b.customer?.address || '-');
    if (input.driver) {
      label('Driver / Operator', input.driver.name || '-');
      label('Driver phone', input.driver.phone || '-');
    }

    text('2. Vehicle', { size: 11, bold: true, color: [0.05, 0.32, 0.26] });
    label(
      'Vehicle',
      input.vehicle
        ? `${input.vehicle.make || ''} ${input.vehicle.model || ''} ${input.vehicle.variant || ''}`.trim()
        : 'Not assigned',
    );
    label('Registration', input.vehicle?.registrationNumber || '-');
    label('Fuel / transmission', [input.vehicle?.fuelType, input.vehicle?.transmission].filter(Boolean).join(' / ') || '-');
    label('Branch', b.branchId || '-');
    label('Scheduled start', b.scheduledAt ? new Date(b.scheduledAt).toISOString() : '-');
    label('Estimated hours', b.estimatedHours ?? '-');

    text('3. Trip and commercial terms', { size: 11, bold: true, color: [0.05, 0.32, 0.26] });
    label('Pickup', b.trip?.pickup || b.trip?.pickupAddress || '-');
    label('Drop', b.trip?.drop || b.trip?.dropAddress || '-');
    label('Booking type', b.bookingType || '-');
    label('Total', `INR ${Number(b.pricingSnapshot?.total || 0).toFixed(2)}`);
    label('Deposit', `INR ${Number(b.depositAmount || 0).toFixed(2)}`);
    label('Terms version', this.termsVersion());

    text('4. Agreement', { size: 11, bold: true, color: [0.05, 0.32, 0.26] });
    text(
      'The customer confirms that the vehicle details, trip, commercial terms and handover condition recorded in this agreement are correct. The customer accepts responsibility for the vehicle during the rental period, subject to the applicable rental terms, insurance, traffic law and the company cancellation/damage policy. The electronic signature below is bound to the document hash and is retained with the signed PDF in the immutable contract archive.',
      { size: 9.2 },
    );
    text(
      'The company confirms that it is authorised to rent the vehicle and that the signer is authorised to execute this agreement on its behalf. Any handover checklist, inspection record and additional signature attached to this booking form part of the agreement.',
      { size: 9.2 },
    );

    text('5. Electronic signature record', { size: 11, bold: true, color: [0.05, 0.32, 0.26] });
    text(`Document SHA-256: ${documentHash}`, { size: 8.3 });
    text(`Archive version: ${version}`, { size: 8.3 });
    text(`Signed at: ${new Date().toISOString()}`, { size: 8.3 });

    for (const role of Object.keys(signatures).sort()) {
      const signature = signatures[role];
      ensure(150);
      rule();
      text(this.roleLabel(role), { size: 10, bold: true });
      label('Signer name', signature.signer?.name || signature.signedByName || '-');
      label('Signer reference', signature.signer?.id || signature.signedBy || '-');
      label('Signed at', signature.signedAt || '-');
      label('IP address', signature.ip || '-');
      label('Signature SHA-256', signature.signatureHash || '-');
      label('E-sign provider', signature.provider || '-');
      label('Envelope', signature.envelopeId || '-');
      label('Verification', signature.verificationMethod || '-');
      const image = signatureImage(signature.signatureDataUrl);
      if (image) {
        try {
          const embedded =
            image.mime === 'png' ? await pdf.embedPng(image.bytes) : await pdf.embedJpg(image.bytes);
          const scaled = embedded.scaleToFit(190, 58);
          ensure(scaled.height + 16);
          page.drawImage(embedded, {
            x: margin,
            y: y - scaled.height,
            width: scaled.width,
            height: scaled.height,
          });
          y -= scaled.height + 12;
        } catch {
          text('Signature image could not be embedded; hash and certificate are retained.', {
            size: 8,
            color: [0.65, 0.25, 0.15],
          });
        }
      }
    }

    y -= 6;
    rule();
    text(
      'This PDF is the archived execution copy. The immutable archive digest is stored separately from the PDF and is verified against the stored bytes on download.',
      { size: 8, color: [0.35, 0.4, 0.38] },
    );

    const pages = pdf.getPages();
    pages.forEach((p, index) => {
      p.drawText(`Contract ${contractNumber}  |  Page ${index + 1} of ${pages.length}`, {
        x: margin,
        y: 28,
        size: 7.5,
        font: regular,
        color: rgb(0.42, 0.48, 0.45),
      });
    });

    pdf.setTitle(`Rental Agreement ${contractNumber}`);
    pdf.setSubject('Executed vehicle rental agreement');
    pdf.setAuthor(companyName);
    pdf.setCreator('VedaSynk contract archive');
    pdf.setProducer('VedaSynk contract archive');
    pdf.setCreationDate(new Date());
    pdf.setModificationDate(new Date());
    return pdf.save();
  }

  async finalize(input: ContractSigningContext): Promise<ContractFinalizeResult> {
    const existing = input.booking?.digitalContract || {};
    const signatures = this.normalizeSignatures(existing);
    const contractNumber = this.contractNumber(input.booking, existing);

    // Idempotent per signer role. The archive is append-only; a repeated
    // signature never overwrites an executed version.
    if (signatures[input.role]) {
      const archives = this.previousArchives(existing);
      return {
        contract: existing,
        archive: archives[archives.length - 1],
        created: false,
      };
    }

    const image = signatureImage(input.signatureDataUrl);
    if (!image) {
      throw new BadRequestException('A PNG or JPEG signature image is required for contract archival');
    }
    if (image.bytes.length > 2_000_000) {
      throw new BadRequestException('Signature image is too large for contract archival');
    }

    const previousHashes = Object.values(signatures)
      .map((signature: any) => String(signature.signatureHash || ''))
      .filter(Boolean);
    const payload = this.basePayload(input, contractNumber, previousHashes);
    const documentHash = sha256(stableJson(payload));
    const signedAt = new Date();
    const signatureHash = sha256(input.signatureDataUrl);

    const verification = await this.esign.verify({
      companyId: input.companyId,
      bookingId: String(input.booking._id),
      bookingNumber: input.booking.bookingNumber,
      contractNumber,
      documentHash,
      signatureDataUrl: input.signatureDataUrl,
      signer: input.signer,
      signedAt,
      ip: input.ip,
      userAgent: input.userAgent,
    });
    if (!verification.verified) {
      throw new BadRequestException('E-sign provider did not verify the signature');
    }

    const signatureRecord = {
      role: input.role,
      signer: input.signer,
      signedBy: input.signer.id,
      signedByName: input.signer.name,
      signedAt: signedAt.toISOString(),
      ip: input.ip,
      userAgent: input.userAgent,
      signatureHash,
      signatureDataUrl: input.signatureDataUrl,
      provider: verification.provider,
      envelopeId: verification.envelopeId,
      providerEventId: verification.providerEventId,
      verificationMethod: verification.verificationMethod,
      certificate: verification.certificate,
    };
    const nextSignatures = { ...signatures, [input.role]: signatureRecord };
    const previousArchives = this.previousArchives(existing);
    const version = previousArchives.length + 1;
    const pdf = await this.buildPdf(input, contractNumber, nextSignatures, documentHash, version);
    const pdfBuffer = Buffer.from(pdf);
    const pdfHash = sha256(pdfBuffer);
    const stored = await this.storage.savePrivate(
      pdfBuffer,
      `${contractNumber}-v${version}.pdf`,
      'application/pdf',
      'contract',
      24 * 3600,
      input.companyId,
    );

    const archive: ContractArchiveRecord = {
      version,
      fileRef: stored.fileRef,
      sha256: pdfHash,
      size: pdfBuffer.length,
      mime: 'application/pdf',
      archivedAt: new Date().toISOString(),
      documentHash,
      signatureHashes: Object.values(nextSignatures)
        .map((signature: any) => String(signature.signatureHash || ''))
        .filter(Boolean)
        .sort(),
      provider: verification.provider,
      envelopeId: verification.envelopeId,
      signerRole: input.role,
      immutable: true,
    };

    const contract = {
      ...existing,
      contractNumber,
      status: 'Signed',
      termsVersion: this.termsVersion(),
      signedAt,
      signedBy: input.signer.id,
      signedIp: input.ip,
      signedUserAgent: input.userAgent,
      signatureDataUrl: input.signatureDataUrl,
      ...(input.role === 'customer' ? { customerSignatureDataUrl: input.signatureDataUrl } : {}),
      ...(input.role === 'driver' ? { driverSignatureDataUrl: input.signatureDataUrl } : {}),
      ...(input.role === 'staff' ? { staffSignatureDataUrl: input.signatureDataUrl } : {}),
      signatures: nextSignatures,
      archive,
      archiveVersions: [...previousArchives, archive],
      latestArchiveVersion: version,
      esignProvider: verification.provider,
      lastEnvelopeId: verification.envelopeId,
    };
    return { contract, archive, created: true };
  }

  describeArchive(companyId: string, contract: any) {
    const versions = this.previousArchives(contract);
    const latest = versions[versions.length - 1] || null;
    const exp = Math.floor(Date.now() / 1000) + 15 * 60;
    const present = (archive: any) =>
      archive
        ? {
            ...archive,
            downloadUrl: this.storage.signedPrivateUrl(archive.fileRef, exp, companyId),
            downloadExpiresAt: new Date(exp * 1000).toISOString(),
          }
        : null;
    return {
      latest: present(latest),
      versions: versions.map(present),
    };
  }

  async verifyArchive(companyId: string, contract: any) {
    const versions = this.previousArchives(contract);
    const latest = versions[versions.length - 1];
    if (!latest?.fileRef || !latest?.sha256) {
      throw new NotFoundException('No archived contract PDF exists');
    }
    const object = await this.storage.getFile(latest.fileRef);
    if (!object) throw new NotFoundException('Archived contract PDF is missing from storage');
    const bytes = await streamToBuffer(object.stream);
    const actual = sha256(bytes);
    return {
      ok: actual === latest.sha256,
      companyId,
      version: latest.version,
      fileRef: latest.fileRef,
      expectedSha256: latest.sha256,
      actualSha256: actual,
      size: bytes.length,
      checkedAt: new Date().toISOString(),
    };
  }
}
