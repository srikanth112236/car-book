import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { LoginAudit, LoginAuditSchema } from './schemas/login-audit.schema';
import { WorkspaceMembership, WorkspaceMembershipSchema } from './schemas/workspace-membership.schema';
import { UsersModule } from '../users/users.module';
import { RolesModule } from '../roles/roles.module';
import { SuperadminModule } from '../superadmin/superadmin.module';

@Module({
  imports: [
    UsersModule,
    RolesModule,
    SuperadminModule,
    JwtModule.register({}),
    MongooseModule.forFeature([
      { name: LoginAudit.name, schema: LoginAuditSchema },
      { name: WorkspaceMembership.name, schema: WorkspaceMembershipSchema },
    ]),
  ],
  providers: [AuthService],
  controllers: [AuthController],
  exports: [AuthService],
})
export class AuthModule {}
