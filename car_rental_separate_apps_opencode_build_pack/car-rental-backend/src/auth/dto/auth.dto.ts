import { IsEmail, IsOptional, IsString, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class LoginDto {
  @ApiProperty({ description: 'Email address or mobile phone number' })
  @IsString()
  email: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  password?: string;

  /** Required when the identity belongs to more than one business workspace. */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  companyId?: string;

  /** Workspace slug (from invite / portal login links) — alternative to companyId. */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  companySlug?: string;

  /** Portal callers send 'CUSTOMER'; staff login omits it. */
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  role?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  mfaToken?: string;
}

export class RegisterDto {
  @ApiProperty() @IsString() @MinLength(2) name: string;
  @ApiProperty() @IsEmail() email: string;
  @ApiProperty() @IsString() phone: string;
  @ApiProperty() @IsString() @MinLength(8) password: string;
  @ApiProperty() @IsString() @MinLength(2) companyName: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() website?: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() turnstileToken?: string;
}

export class RefreshDto {
  @ApiProperty({ required: false }) @IsOptional() @IsString() refreshToken?: string;
}

export class ChangePasswordDto {
  @ApiProperty() @IsString() currentPassword: string;
  @ApiProperty() @IsString() @MinLength(8) newPassword: string;
}

export class VerifyEmailDto {
  @ApiProperty() @IsString() token: string;
}

export class ForgotPasswordDto {
  @ApiProperty() @IsString() email: string;
}

export class ResetPasswordDto {
  @ApiProperty() @IsString() token: string;
  @ApiProperty() @IsString() @MinLength(8) newPassword: string;
}
