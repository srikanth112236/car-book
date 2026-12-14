import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PILOT_UAT_DECISIONS, PILOT_UAT_ROLES, PilotUatDecision, PilotUatRole } from '../schemas/pilot-uat-signoff.schema';

export class CreatePilotUatSignoffDto {
  @ApiPropertyOptional({ default: 'hsr-pilot-2026-11-20' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  pilotId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  branchId?: string;

  @ApiProperty({ enum: PILOT_UAT_ROLES })
  @IsIn(PILOT_UAT_ROLES)
  role: PilotUatRole;

  @ApiProperty({ enum: PILOT_UAT_DECISIONS })
  @IsIn(PILOT_UAT_DECISIONS)
  decision: PilotUatDecision;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  signerName: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  signerTitle?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  comments?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  conditions?: string[];
}

export class RevokePilotUatSignoffDto {
  @ApiProperty()
  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  reason: string;
}
