import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ReceiptDto } from '../expense/expense.dto';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const KINDS = ['RECEIPT', 'INVOICE', 'REFUND'];
const OWNERS = ['COMPANY', 'PERSONAL', 'UNSURE'];

export class ImportedReceiptDto {
  @IsString()
  @MaxLength(400)
  key: string;

  @IsIn(KINDS)
  kind: 'RECEIPT' | 'INVOICE' | 'REFUND';

  @IsIn(OWNERS)
  owner: 'COMPANY' | 'PERSONAL' | 'UNSURE';

  @Matches(DAY, { message: 'date must be YYYY-MM-DD' })
  date: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  vendor?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  docNumber?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1_000_000_000)
  amount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  paidWith?: string;

  @IsOptional()
  @IsString()
  @MaxLength(320)
  mailbox?: string;

  @IsOptional()
  @IsString()
  @MaxLength(320)
  sender?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  subject?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @IsArray()
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => ReceiptDto)
  files: ReceiptDto[];
}

export class ImportReceiptsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ImportedReceiptDto)
  items: ImportedReceiptDto[];
}

export class PairDto {
  @IsString()
  receiptId: string;

  @IsString()
  bankTransactionId: string;
}

export class AttachReceiptsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PairDto)
  pairs: PairDto[];
}

export class ChangeReceiptDto {
  @IsOptional()
  @IsIn(OWNERS)
  owner?: 'COMPANY' | 'PERSONAL' | 'UNSURE';

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1_000_000_000)
  amount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  vendor?: string;

  @IsOptional()
  @Matches(DAY, { message: 'date must be YYYY-MM-DD' })
  date?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class ReceiptExpenseDto {
  @IsString()
  accountId: string;

  @IsBoolean()
  reimbursable: boolean;

  @IsOptional()
  @IsString()
  paidFromAccountId?: string;
}
