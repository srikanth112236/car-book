import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { MalwareScannerService } from './malware-scanner.service';
import { retentionPolicy, retentionUntilFor, retentionYearsFor } from './media-retention';

const EICAR = Buffer.from(
  'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
  'latin1',
);
const CLEAN_PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<<>>\n%%EOF', 'latin1');
const ACTIVE_PDF = Buffer.from('%PDF-1.4\n<< /OpenAction 1 0 R /JavaScript (app.alert(1)) >>\n%%EOF', 'latin1');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const MZ = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03]);
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);

describe('Uploads security (S16)', () => {
  const scanner = new MalwareScannerService();

  it('rejects the EICAR test file', async () => {
    await expect(scanner.assertClean(EICAR, 'eicar.pdf', 'application/pdf')).rejects.toThrow(
      /malware scan: EICAR/,
    );
  });

  it('rejects executable magic bytes', async () => {
    await expect(scanner.assertClean(MZ, 'invoice.pdf', 'application/pdf')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects PDF active content', async () => {
    await expect(scanner.assertClean(ACTIVE_PDF, 'doc.pdf', 'application/pdf')).rejects.toThrow(
      /PDF-ActiveContent/,
    );
  });

  it('rejects an archive disguised as an image', async () => {
    await expect(scanner.assertClean(ZIP, 'photo.png', 'image/png')).rejects.toThrow(
      /Archive-In-Document/,
    );
  });

  it('accepts clean PDF and PNG content', async () => {
    await expect(scanner.assertClean(CLEAN_PDF, 'doc.pdf', 'application/pdf')).resolves.toMatchObject({
      clean: true,
    });
    await expect(scanner.assertClean(PNG, 'photo.png', 'image/png')).resolves.toMatchObject({ clean: true });
  });

  it('fails closed when the scan engine errors', async () => {
    class BrokenScanner extends MalwareScannerService {
      protected async scanWithProvider(): Promise<any> {
        throw new Error('engine offline');
      }
    }
    await expect(new BrokenScanner().assertClean(PNG, 'photo.png', 'image/png')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});

describe('Media retention policy (S16)', () => {
  it('uses the documented years per category with a safe default', () => {
    expect(retentionYearsFor('kyc')).toBe(7);
    expect(retentionYearsFor('contract')).toBe(8);
    expect(retentionYearsFor('handover')).toBe(3);
    expect(retentionYearsFor('export')).toBe(1);
    expect(retentionYearsFor('unknown-category')).toBe(1);
    expect(retentionPolicy().length).toBeGreaterThanOrEqual(6);
  });

  it('computes the end of the window from now', () => {
    const now = new Date('2026-12-13T00:00:00.000Z');
    const until = retentionUntilFor('kyc', now);
    expect(until.getUTCFullYear()).toBe(2033);
    expect(until.getTime()).toBeGreaterThan(now.getTime());
    expect(retentionUntilFor('general', now).getUTCFullYear()).toBe(2027);
  });
});
