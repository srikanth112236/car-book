import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export interface AuthUser {
  sub: string;
  name?: string;
  email: string;
  phone?: string;
  role?: string;
  isTenantAdmin?: boolean;
  companyId: string;
  branchIds: string[];
  allBranches: boolean;
  activeBranchId?: string;
  roleIds: string[];
  branchRoleIds?: Record<string, string[]>;
  permissions: string[];
  isPlatformSuperAdmin?: boolean;
  mfaEnabled?: boolean;
  driverId?: string;
  customerId?: string;
  sellerId?: string;
  isVendor?: boolean;
  isDriver?: boolean;
  isCustomer?: boolean;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => {
    return ctx.switchToHttp().getRequest().user;
  },
);
