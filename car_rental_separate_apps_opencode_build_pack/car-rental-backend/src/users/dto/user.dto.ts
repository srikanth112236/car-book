import { IsArray, IsBoolean, IsEmail, IsIn, IsObject, IsOptional, IsString, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateUserDto {
  @ApiProperty() @IsString() name: string;
  @ApiProperty() @IsEmail() email: string;
  @ApiProperty() @IsString() phone: string;
  @ApiProperty() @IsString() @MinLength(8) password: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() branchId?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsArray() branchIds?: string[];
  @ApiProperty({ required: false }) @IsOptional() @IsBoolean() allBranches?: boolean;
  @ApiProperty({ required: false }) @IsOptional() @IsArray() roleIds?: string[];
  @ApiProperty({ required: false, default: 'active' })
  @IsOptional() @IsIn(['active', 'inactive', 'suspended']) status?: string;
}

export class UpdateUserDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsArray() roleIds?: string[];
  @IsOptional() @IsArray() branchIds?: string[];
  @IsOptional() @IsBoolean() allBranches?: boolean;
}

/**
 * Self-service profile fields only. Role, branch, company, status and
 * platform identity are intentionally absent so this route can never be used
 * for privilege escalation.
 */
export class UpdateSelfDto {
  @IsOptional() @IsString() @MinLength(1) name?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() avatar?: string;
  @IsOptional() @IsString() designation?: string;
  @IsOptional() @IsString() department?: string;
  @IsOptional() @IsObject() notificationPreferences?: Record<string, any>;
}
