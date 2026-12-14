import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { createHash } from 'crypto';
import { existsSync, readFileSync, readdirSync } from 'fs';
import { basename, join, resolve } from 'path';
import { AuditLogService } from '../common/audit/audit-log.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import {
  PILOT_UAT_ROLES,
  PilotUatRole,
  PilotUatSignoff,
  PilotUatSignoffDocument,
} from './schemas/pilot-uat-signoff.schema';
import { CreatePilotUatSignoffDto } from './dto/pilot-uat.dto';

const DEFAULT_PILOT_ID = 'hsr-pilot-2026-11-20';

@Injectable()
export class PilotUatService {
  constructor(
    @InjectModel(PilotUatSignoff.name)
    private readonly signoffs: Model<PilotUatSignoffDocument>,
    private readonly audit: AuditLogService,
  ) {}

  private pilotId(value?: string): string {
    return String(value || process.env.PILOT_UAT_ID || DEFAULT_PILOT_ID).trim();
  }

  private assertTenantStaff(user: AuthUser) {
    if (user.isPlatformSuperAdmin) {
      throw new ForbiddenException('Platform staff cannot sign tenant pilot UAT');
    }
    const role = String(user.role || '').toUpperCase();
    const allowed =
      user.isTenantAdmin === true ||
      ['TENANT_ADMIN', 'STAFF', 'SALES_EXECUTIVE'].includes(role);
    if (!allowed) {
      throw new ForbiddenException('Only tenant staff can sign pilot UAT');
    }
  }

  private isTenantAdmin(user: AuthUser): boolean {
    // The guard can mark a staffer with an Admin role as tenant admin. For
    // UAT owner attestation, require the explicit tenant-owner role marker.
    return String(user.role || '').toUpperCase() === 'TENANT_ADMIN';
  }

  private assertTenantAdmin(user: AuthUser) {
    if (!this.isTenantAdmin(user)) {
      throw new ForbiddenException('Only a tenant admin can revoke a UAT signature');
    }
  }

  private assertRoleSigner(user: AuthUser, role: PilotUatRole) {
    if (role === 'owner' && !this.isTenantAdmin(user)) {
      throw new ForbiddenException('Owner sign-off requires a tenant admin account');
    }

    const rawMap = String(process.env.PILOT_UAT_SIGNER_MAP || '').trim();
    if (!rawMap) return;

    let map: Record<string, string[]>;
    try {
      map = JSON.parse(rawMap);
    } catch {
      throw new ForbiddenException('PILOT_UAT_SIGNER_MAP is not valid JSON');
    }
    const allowed = Array.isArray(map?.[role])
      ? map[role].map((email) => String(email).trim().toLowerCase())
      : [];
    if (allowed.length && !allowed.includes(String(user.email || '').toLowerCase())) {
      throw new ForbiddenException(`${role} sign-off is restricted to the configured signer`);
    }
  }

  private evidenceDir(): string {
    return resolve(process.cwd(), process.env.EVIDENCE_DIR || 'backups');
  }

  private technicalEvidence(ref?: string) {
    const configured = String(ref || process.env.PILOT_UAT_EVIDENCE_REF || '').trim();
    const dir = this.evidenceDir();
    let file: string | null = null;

    if (configured) {
      file = resolve(process.cwd(), configured);
    } else if (existsSync(dir)) {
      const candidates = readdirSync(dir)
        .filter((name) => /^pilot-uat-.*\.json$/i.test(name))
        .sort()
        .reverse();
      if (candidates.length) file = join(dir, candidates[0]);
    }

    if (!file || !existsSync(file)) {
      return {
        available: false,
        ref: configured || null,
        error: 'pilot-uat evidence JSON not found',
      };
    }

    try {
      const raw = readFileSync(file);
      const parsed = JSON.parse(raw.toString('utf8'));
      return {
        available: true,
        ref: file.startsWith(process.cwd())
          ? file.slice(process.cwd().length + 1).replace(/\\/g, '/')
          : basename(file),
        hash: createHash('sha256').update(raw).digest('hex'),
        branch: parsed.branch ?? null,
        executedAt: parsed.startedAt ?? null,
        passed: Number(parsed.passed ?? 0),
        failed: Number(parsed.failed ?? 0),
        checks: Array.isArray(parsed.checks) ? parsed.checks : [],
      };
    } catch (error: any) {
      return {
        available: false,
        ref: configured || basename(file),
        error: `could not read pilot-uat evidence: ${error.message}`,
      };
    }
  }

  private activeSignoffs(companyId: string, pilotId: string) {
    return this.signoffs
      .find({ companyId, pilotId, status: 'signed' })
      .sort({ signedAt: -1 })
      .lean();
  }

  async status(user: AuthUser, pilotIdInput?: string) {
    this.assertTenantStaff(user);
    const pilotId = this.pilotId(pilotIdInput);
    const rows = await this.activeSignoffs(user.companyId, pilotId);
    const byRole = new Map(rows.map((row: any) => [row.role, row]));

    const roles = PILOT_UAT_ROLES.map((role) => {
      const signed: any = byRole.get(role);
      const decision = signed?.decision ?? null;
      return {
        role,
        signed: Boolean(signed),
        approved: decision === 'approved' || decision === 'approved_with_conditions',
        decision,
        signerName: signed?.signerName ?? null,
        signerTitle: signed?.signerTitle ?? null,
        signedAt: signed?.signedAt ?? null,
        comments: signed?.comments ?? null,
        conditions: signed?.conditions ?? [],
        signoffId: signed?._id ? String(signed._id) : null,
      };
    });

    const approvedRoles = roles.filter((row) => row.approved).map((row) => row.role);
    const rejectedRoles = roles
      .filter((row) => row.decision === 'rejected')
      .map((row) => row.role);
    const pendingRoles = roles.filter((row) => !row.signed).map((row) => row.role);

    return {
      pilotId,
      technical: this.technicalEvidence(),
      requiredRoles: [...PILOT_UAT_ROLES],
      roles,
      signedRoles: roles.filter((row) => row.signed).map((row) => row.role),
      approvedRoles,
      rejectedRoles,
      pendingRoles,
      conditions: roles.flatMap((row) =>
        row.conditions.map((condition) => ({ role: row.role, condition })),
      ),
      complete: approvedRoles.length === PILOT_UAT_ROLES.length,
      generatedAt: new Date().toISOString(),
    };
  }

  async sign(
    user: AuthUser,
    dto: CreatePilotUatSignoffDto,
    meta: { ip?: string; userAgent?: string },
  ) {
    this.assertTenantStaff(user);
    this.assertRoleSigner(user, dto.role);
    const pilotId = this.pilotId(dto.pilotId);
    const conditions = Array.isArray(dto.conditions)
      ? dto.conditions.map((value) => String(value).trim()).filter(Boolean)
      : [];

    if (dto.decision === 'rejected' && !String(dto.comments || '').trim()) {
      throw new BadRequestException('Rejection requires a comment explaining the blocker');
    }
    if (dto.decision === 'approved_with_conditions' && conditions.length === 0) {
      throw new BadRequestException('Conditional approval requires at least one condition');
    }

    const existing = await this.signoffs.findOne({
      companyId: user.companyId,
      pilotId,
      role: dto.role,
      status: 'signed',
    });
    if (existing) {
      throw new ConflictException(`A ${dto.role} sign-off already exists for this pilot`);
    }

    const sameSigner = await this.signoffs.findOne({
      companyId: user.companyId,
      pilotId,
      status: 'signed',
      signerUserId: String(user.sub),
      role: { $ne: dto.role },
    });
    if (sameSigner) {
      throw new ConflictException('Each UAT role must be signed by a different person');
    }

    const evidence = this.technicalEvidence();
    if (!evidence.available) {
      throw new BadRequestException('Technical UAT evidence is not available; run npm run pilot:uat first');
    }
    if (Number(evidence.failed) > 0) {
      throw new BadRequestException('Technical UAT has failing checks; fix them before collecting sign-offs');
    }
    const signedAt = new Date();
    const payload = {
      companyId: user.companyId,
      pilotId,
      role: dto.role,
      decision: dto.decision,
      signerUserId: user.sub,
      signerName: dto.signerName.trim(),
      signerTitle: dto.signerTitle?.trim() || null,
      signerEmail: user.email,
      comments: dto.comments?.trim() || null,
      conditions,
      branchId: dto.branchId || null,
      technicalEvidenceRef: evidence.available ? evidence.ref : null,
      technicalEvidenceHash: evidence.available ? evidence.hash : null,
      signedAt: signedAt.toISOString(),
    };
    const payloadHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');

    const created = await this.signoffs.create({
      ...payload,
      technicalEvidenceRef: payload.technicalEvidenceRef ?? undefined,
      technicalEvidenceHash: payload.technicalEvidenceHash ?? undefined,
      branchId: payload.branchId ?? undefined,
      comments: payload.comments ?? undefined,
      signerTitle: payload.signerTitle ?? undefined,
      conditions,
      payloadHash,
      status: 'signed',
      signedAt,
      ip: meta.ip,
      userAgent: meta.userAgent,
      version: 1,
    });

    await this.audit.write({
      companyId: user.companyId,
      branchId: dto.branchId,
      actorId: user.sub,
      action: 'pilot.uat.signoff',
      entity: 'pilotuatsignoff',
      entityId: String(created._id),
      after: {
        pilotId,
        role: dto.role,
        decision: dto.decision,
        signerName: dto.signerName,
        conditions,
        technicalEvidenceRef: payload.technicalEvidenceRef,
        technicalEvidenceHash: payload.technicalEvidenceHash,
        payloadHash,
      },
    });

    return created.toObject();
  }

  async revoke(user: AuthUser, pilotIdInput: string | undefined, id: string, reason: string) {
    this.assertTenantStaff(user);
    const pilotId = this.pilotId(pilotIdInput);
    const row = await this.signoffs.findOne({
      _id: id,
      companyId: user.companyId,
      pilotId,
    });
    if (!row) throw new NotFoundException('UAT sign-off not found');
    if (row.status === 'revoked') throw new BadRequestException('UAT sign-off is already revoked');

    // A signer may withdraw their own signature; a tenant admin may revoke any.
    const role = String(user.role || '').toUpperCase();
    const isAdmin = user.isTenantAdmin === true || role === 'TENANT_ADMIN';
    if (!isAdmin && String(row.signerUserId) !== String(user.sub)) {
      throw new ForbiddenException('Only the signer or a tenant admin can revoke this signature');
    }

    row.status = 'revoked';
    row.revokedAt = new Date();
    row.revokedBy = user.sub;
    row.revokeReason = reason.trim();
    await row.save();

    await this.audit.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'pilot.uat.signoff.revoke',
      entity: 'pilotuatsignoff',
      entityId: String(row._id),
      before: {
        pilotId,
        role: row.role,
        decision: row.decision,
        status: 'signed',
      },
      after: {
        pilotId,
        role: row.role,
        status: 'revoked',
        reason: reason.trim(),
      },
    });

    return { revoked: true, id: String(row._id) };
  }
}
