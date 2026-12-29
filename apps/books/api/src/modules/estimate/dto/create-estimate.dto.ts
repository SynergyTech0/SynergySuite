import {
  IsString,
  IsDateString,
  IsNumber,
  IsOptional,
  IsArray,
  IsIn,
  IsInt,
  ValidateNested,
  ArrayMinSize,
  MaxLength,
  Min,
  Max,
  Matches,
} from 'class-validator';
import { Type } from 'class-transformer';

export class EstimateLineItemDto {
  @IsString()
  @MaxLength(500)
  description: string;

  @IsNumber()
  @Min(0)
  quantity: number;

  @IsNumber()
  unitPrice: number;
}

export class CreateEstimateDto {
  @IsString()
  customerId: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  subject?: string;

  @IsDateString()
  estimateDate: string;

  @IsDateString()
  expiryDate: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  notes?: string;

  @IsOptional()
  @IsString()
  @MaxLength(8000)
  terms?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  taxRate?: number;

  @IsOptional()
  @IsString()
  currency?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => EstimateLineItemDto)
  lineItems: EstimateLineItemDto[];
}

export class UpdateEstimateStatusDto {
  @IsIn(['DRAFT', 'SENT', 'VIEWED', 'ACCEPTED', 'REJECTED', 'EXPIRED'])
  status: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  acceptedBy?: string;
}

export class ConvertEstimateDto {
  @IsOptional()
  @IsDateString()
  invoiceDate?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  netDays?: number;
}

export class QuoteDefaultsDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  validDays?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  netDays?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  unitPrice?: number;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  notes?: string;

  @IsOptional()
  @IsString()
  @MaxLength(8000)
  terms?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  footer?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  website?: string;

  @IsOptional()
  @IsString()
  @MaxLength(90000)
  @Matches(/^(|https:\/\/\S+|data:image\/(png|jpeg|svg\+xml);base64,[A-Za-z0-9+/=]+)$/)
  logoUrl?: string;
}
