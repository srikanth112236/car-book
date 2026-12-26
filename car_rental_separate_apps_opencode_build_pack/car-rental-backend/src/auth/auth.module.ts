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
import { NotificationsModule } from '../notifications/notifications.module';
import { CounterService } from '../common/utils/counter.service';
import { CustomerAuthController } from './customer-auth.controller';
import { CustomerAuthService } from './customer-auth.service';

@Module({
  imports: [
    UsersModule,
    RolesModule,
    SuperadminModule,
    NotificationsModule,
    JwtModule.register({}),
    MongooseModule.forFeature([
      { name: LoginAudit.name, schema: LoginAuditSchema },
      { name: WorkspaceMembership.name, schema: WorkspaceMembershipSchema },
    ]),
  ],
  providers: [AuthService, CustomerAuthService, CounterService],
  controllers: [AuthController, CustomerAuthController],
  exports: [AuthService, CustomerAuthService],
})
export class AuthModule {}
