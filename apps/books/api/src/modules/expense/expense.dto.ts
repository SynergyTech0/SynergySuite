import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class ReceiptDto {
  @IsString()
  @MaxLength(255)
  fileName: string;

  @IsString()
  @MaxLength(100)
  mimeType: string;

  @IsString()
  base64: string;
}

export class CreateExpenseDto {
  @Matches(DAY, { message: 'expenseDate must be YYYY-MM-DD' })
  expenseDate: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1_000_000_000)
  amount: number;

  @IsString()
  @MaxLength(200)
  merchant: string;

  @IsString()
  accountId: string;

  @IsBoolean()
  reimbursable: boolean;

  @IsOptional()
  @IsString()
  paidFromAccountId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsString()
  vendorId?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => ReceiptDto)
  receipt?: ReceiptDto;
}

export class UpdateExpenseDto extends CreateExpenseDto {
  @IsOptional()
  @IsBoolean()
  removeReceipt?: boolean;
}

export class RejectExpenseDto {
  @IsString()
  @MaxLength(1000)
  reason: string;
}

export class ReimburseDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsString({ each: true })
  ids: string[];

  @IsString()
  paidFromAccountId: string;

  @Matches(DAY, { message: 'date must be YYYY-MM-DD' })
  date: string;
}
