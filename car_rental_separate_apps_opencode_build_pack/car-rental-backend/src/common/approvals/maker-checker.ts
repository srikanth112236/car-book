import { BadRequestException, ForbiddenException } from '@nestjs/common';

/**
 * Central maker-checker rule used by every approval surface.
 *
 * A requester may never silently approve their own request. The only escape
 * hatch is an explicitly policy-permitted privileged override (tenant/platform
 * owner when policy is not `never`), and that override must carry a written
 * reason of at least 5 characters so it is auditable.
 *
 * Returns true when the approval used an owner/privileged self-override.
 */
export function assertIndependentApprover(input: {
  actorId?: string | null;
  requesterId?: string | null;
  forbiddenMessage: string;
  allowOverride?: boolean;
  overrideReason?: string | null;
  overridePrompt?: string;
}): boolean {
  const samePerson =
    Boolean(input.actorId) &&
    Boolean(input.requesterId) &&
    String(input.requesterId) === String(input.actorId);
  if (!samePerson) return false;

  if (!input.allowOverride) {
    throw new ForbiddenException(input.forbiddenMessage);
  }
  const reason = String(input.overrideReason || '').trim();
  if (reason.length < 5) {
    throw new BadRequestException(
      input.overridePrompt || 'Enter a reason of at least 5 characters for this self-approval',
    );
  }
  return true;
}
