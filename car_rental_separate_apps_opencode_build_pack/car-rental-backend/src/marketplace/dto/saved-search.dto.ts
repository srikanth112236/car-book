import { IsBoolean, IsObject, IsOptional, IsString, Length } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateSavedSearchDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 80) name?: string;
  @ApiProperty({ type: Object }) @IsObject() filters: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 2000) query?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() alertsEnabled?: boolean;
}

export class UpdateSavedSearchDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 80) name?: string;
  @ApiPropertyOptional({ type: Object }) @IsOptional() @IsObject() filters?: Record<string, any>;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 2000) query?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() alertsEnabled?: boolean;
}
