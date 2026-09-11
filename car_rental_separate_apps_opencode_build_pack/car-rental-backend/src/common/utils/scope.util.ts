import { ForbiddenException } from '@nestjs/common';
import type { AuthUser } from '../decorators/current-user.decorator';

/** Enforce cross-company isolation: resource must belong to user's company. */
export function assertSameCompany(user: AuthUser, resourceCompanyId?: string) {
  if (user.isPlatformSuperAdmin) return;
  if (!resourceCompanyId) {
    throw new ForbiddenException('Resource missing tenant identifier');
  }
  if (resourceCompanyId !== user.companyId) {
    throw new ForbiddenException('Cross-company access denied');
  }
}

/** Enforce branch scoping when multi-branch is used. */
export function assertBranchAccess(user: AuthUser, branchId?: string) {
  if (!branchId || branchId === 'all') return;
  if (user.allBranches) return;
  if (!user.branchIds || user.branchIds.length === 0) return;
  if (!user.branchIds.includes(branchId)) {
    throw new ForbiddenException('Branch access denied');
  }
}

export function toPaged<T>(items: T[], total: number, page: number, limit: number) {
  return {
    success: true,
    data: items,
    meta: { total, page, limit, pages: Math.ceil(total / limit) },
  };
}
