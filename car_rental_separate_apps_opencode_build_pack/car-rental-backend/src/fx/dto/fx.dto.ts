import { ApiProperty } from '@nestjs/swagger';
import { IsDateString, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';

export class UpsertFxRateDto {
  @ApiProperty({ example: 'USD' })
  @IsString()
  quoteCurrency: string;

  @ApiProperty({ example: 0.012, description: 'Quote currency units per 1 INR' })
  @IsNumber()
  @Min(0.00000001)
  @Max(100000)
  ratePerInr: number;

  @ApiProperty({ required: false, description: 'Publication day (defaults to today UTC)' })
  @IsOptional()
  @IsDateString()
  effectiveDate?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  note?: string;
}
