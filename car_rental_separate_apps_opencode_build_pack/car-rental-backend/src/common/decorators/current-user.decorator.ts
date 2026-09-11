import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export interface AuthUser {
  sub: string;
  name?: string;
  email: string;
  role?: string;
  isTenantAdmin?: boolean;
  companyId: string;
  branchIds: string[];
  allBranches: boolean;
  roleIds: string[];
  permissions: string[];
  isPlatformSuperAdmin?: boolean;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => {
    return ctx.switchToHttp().getRequest().user;
  },
);
