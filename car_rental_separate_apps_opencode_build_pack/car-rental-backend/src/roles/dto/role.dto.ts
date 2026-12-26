import { IsArray, IsOptional, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateRoleDto {
  @ApiProperty() @IsString() name: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() description?: string;
  @ApiProperty({ type: [String], default: [] }) @IsArray() permissions: string[];
}

export class UpdateRoleDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsArray() permissions?: string[];
}

export const ALL_PERMISSIONS = [
  'leads.view', 'leads.create', 'leads.edit', 'leads.assign',
  'customers.view', 'customers.create', 'customers.edit',
  'bookings.view', 'bookings.create', 'bookings.edit', 'bookings.cancel', 'bookings.confirm',
  'quotes.view', 'quotes.create',
  'vehicles.view', 'vehicles.manage',
  'drivers.view', 'drivers.manage', 'drivers.assign',
  'driver.duty', 'driver.trips', 'driver.handover',
  'rides.view', 'rides.manage',
  'payments.view', 'payments.manage', 'payments.refund',
  'subscriptions.view', 'subscriptions.manage',
  'invoices.view', 'invoices.create', 'invoices.manage',
  'finance.manage',
  'discounts.manage', 'offers.manage',
  'rewards.view', 'rewards.manage', 'rewards.grants.adjust',
  'referrals.view', 'referrals.manage',
  'notifications.view', 'notifications.manage',
  'branches.view',
  'inspection.view', 'inspection.manage', 'inspection.verify',
  'kyc.view', 'kyc.verify',
  'driver.payroll', 'vehicle.documents',
  'customer.portal',
  'reports.view', 'reports.export',
  'settings.manage', 'features.manage',
  'content.manage',
  'ai.use',
  'users.view', 'users.manage',
  'roles.view', 'roles.manage',
  // Marketplace (seller portal, admin console, settlements, disputes).
  'marketplace.listings.view', 'marketplace.listings.manage',
  'marketplace.sellers.manage',
  'marketplace.settlements.view', 'marketplace.settlements.manage',
  'marketplace.disputes.view', 'marketplace.disputes.manage',
  'marketplace.pools.view', 'marketplace.pools.manage', 'marketplace.oneway.manage',
  // Local rides (Ola/Rapido/Uber style) admin/ops console.
  'rides.zones.manage', 'rides.ratecards.manage',
  'rides.ops.manage', 'rides.compliance.manage',
  'rides.settlements.manage', 'rides.disputes.manage',
  'rides.support.manage',
];
