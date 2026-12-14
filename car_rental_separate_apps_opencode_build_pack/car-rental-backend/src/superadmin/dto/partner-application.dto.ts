import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

/** Public partner application. Mirrors the fields PartnerRegisterPage sends. */
export class PartnerApplicationDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(120) name: string;

  @ApiProperty() @IsEmail() @MaxLength(180) email: string;

  @ApiProperty() @IsString() @MaxLength(20)
  @Matches(/^[+\d][\d\s\-()]{6,19}$/, { message: 'Valid phone number required' })
  phone: string;

  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(160) companyName?: string;

  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(40)
  @Matches(/^[A-Za-z0-9_-]*$/, { message: 'Promo code may only contain letters, numbers, dash or underscore' })
  promoCode?: string;

  // Cloudflare Turnstile token (field name matches the widget response).
  @ApiProperty({ required: false }) @IsOptional() @IsString() @MaxLength(2048)
  'cf-turnstile-response'?: string;
}
