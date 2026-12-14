import { ForbiddenException } from '@nestjs/common';
import type { AuthUser } from '../decorators/current-user.decorator';

/**
 * Enforce cross-company isolation: resource must belong to the user's company.
 * Platform SuperAdmin is not a tenant owner; it must use audited impersonation
 * or platform-only services. Direct tenant business records are denied.
 */
export function assertSameCompany(user: AuthUser, resourceCompanyId?: string) {
  if (!resourceCompanyId) {
    throw new ForbiddenException('Resource missing tenant identifier');
  }
  if (String(resourceCompanyId) !== String(user.companyId)) {
    throw new ForbiddenException('Cross-company access denied');
  }
}

/** Enforce branch scoping when multi-branch is used. */
export function assertBranchAccess(user: AuthUser, branchId?: string) {
  if (!branchId || branchId === 'all') return;
  if (user.allBranches) return;
  // Fail-closed: restricted staff without any assigned branch cannot access any branch.
  if (!user.branchIds || user.branchIds.length === 0) {
    throw new ForbiddenException('Branch access denied');
  }
  if (!user.branchIds.includes(branchId)) {
    throw new ForbiddenException('Branch access denied');
  }
}

/**
 * Assert that a concrete resource branch belongs to the caller.
 * Unlike assertBranchAccess(), a missing branch is denied for restricted users:
 * branchless records must never be silently readable across the tenant.
 */
export function assertResourceBranch(user: AuthUser, branchId?: string) {
  if (user.allBranches) return;
  if (!branchId || branchId === 'all') {
    throw new ForbiddenException('Branch access denied');
  }
  if (!user.branchIds || !user.branchIds.includes(branchId)) {
    throw new ForbiddenException('Branch access denied');
  }
}

/** True when the user can operate on at least one of the resource branches. */
export function canAccessAnyBranch(user: AuthUser, branchIds?: Array<string | null | undefined>) {
  if (user.allBranches) return true;
  const assigned = new Set((user.branchIds ?? []).map(String));
  return (branchIds ?? []).some((id) => Boolean(id) && assigned.has(String(id)));
}

/** Merge an OR clause into a filter without replacing an existing branch fence. */
export function mergeOrFilter(filter: any, or: any[]) {
  if (!or.length) return;
  if (filter.$or) {
    filter.$and = [...(filter.$and ?? []), { $or: filter.$or }, { $or: or }];
    delete filter.$or;
  } else if (filter.$and) {
    filter.$and.push({ $or: or });
  } else {
    filter.$or = or;
  }
}

/**
 * Strict branch fence for restricted staff on list endpoints.
 * Strictly matches documents belonging to the user's assigned branch(es).
 * Zero cross-branch data leaks.
 * Returns null ONLY for global staff (allBranches = true).
 * Restricted staff with no assigned branches get a never-matching clause (fail-closed deny).
 */
export function branchFenceOr(user: AuthUser, fields: string[] = ['branchId']): any[] | null {
  if (user.allBranches) return null;
  if (!user.branchIds?.length) {
    return fields.map((f) => ({ [f]: { $in: [] } }));
  }
  const clauses: any[] = [];
  for (const f of fields) {
    clauses.push({ [f]: { $in: user.branchIds } });
  }
  return clauses;
}

/** Merge the default fence into a find filter, preserving $or/$and search clauses. */
export function applyBranchFence(filter: any, user: AuthUser, fields: string[] = ['branchId']) {
  const or = branchFenceOr(user, fields);
  if (!or) return;
  if (filter.$or) {
    filter.$and = [...(filter.$and ?? []), { $or: filter.$or }, { $or: or }];
    delete filter.$or;
  } else if (filter.$and) {
    filter.$and.push({ $or: or });
  } else {
    filter.$or = or;
  }
}

export function toPaged<T>(items: T[], total: number, page: number, limit: number) {
  return {
    success: true,
    data: items,
    meta: { total, page, limit, pages: Math.ceil(total / limit) },
  };
}
