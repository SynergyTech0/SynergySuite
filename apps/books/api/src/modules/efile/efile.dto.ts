import { Type } from 'class-transformer';
import { Allow, IsBoolean, IsEmail, IsIn, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, Length, Matches, MaxLength, ValidateIf, ValidateNested } from 'class-validator';
import type { PaidBy, PayeeKind, PaymentFor } from './lib/form-1099';
import type { FormName } from './lib/filings';
import type { FilingSystem } from './lib/filing-steps';
import type { TinType } from './lib/tax-id';

const KINDS = ['individual', 'partnership', 'corporation', 'tax-exempt', 'unknown'];
const PAID_FOR = ['services', 'legal-fees', 'legal-settlement', 'medical', 'rent', 'royalties', 'other-income', 'goods', 'reimbursement', 'unknown'];
const PAID_BY = ['check', 'ach', 'wire', 'cash', 'card', 'payment-app', 'payment-app-personal', 'unknown'];

export class AddressDto {
  @IsString() @IsNotEmpty() @MaxLength(60) line1: string;
  @IsOptional() @IsString() @MaxLength(60) line2?: string;
  @IsString() @IsNotEmpty() @MaxLength(40) city: string;
  @Matches(/^[A-Z]{2}$/, { message: 'Use the two-letter state.' }) state: string;
  @Matches(/^\d{5}(-?\d{4})?$/, { message: 'A ZIP code has 5 or 9 digits.' }) zip: string;
}

export class FilerDto {
  @IsString() @IsNotEmpty() @MaxLength(75) name: string;
  @ValidateNested() @Type(() => AddressDto) address: AddressDto;
  @IsString() @IsNotEmpty() @MaxLength(27) contactName: string;
  @Matches(/^[\d\s()+.-]{10,20}$/, { message: 'Enter a phone number with area code.' }) contactPhone: string;
  @IsEmail() @MaxLength(40) contactEmail: string;
  @IsOptional() @Matches(/^[A-Za-z0-9]{8}$/, { message: 'The Social Security user ID has 8 characters.' }) bsoUserId?: string;
  @IsOptional() @IsBoolean() closedThisYear?: boolean;
  @IsOptional() @IsString() @MaxLength(12) ein?: string;
  @IsOptional() @IsString() @MaxLength(12) ncWithholdingAccount?: string;
  @IsOptional() @IsObject() stateIds?: Record<string, string>;
}

export class PayeeDto {
  @IsIn(KINDS) kind: PayeeKind;
  @ValidateIf((o: PayeeDto) => o.foreign !== null) @IsBoolean() foreign: boolean | null;
  @IsOptional() @IsBoolean() workedInUs?: boolean | null;
  @IsOptional() @IsBoolean() w8OnFile?: boolean;
  @IsOptional() @IsIn(PAID_FOR) usualFor?: PaymentFor;
  @IsOptional() @IsIn(PAID_BY) usualBy?: PaidBy;
  @IsOptional() @IsIn(['EIN', 'SSN']) tinType?: TinType;
  @IsOptional() @IsString() @MaxLength(75) businessName?: string;
  @IsOptional() @IsString() @MaxLength(20) firstName?: string;
  @IsOptional() @IsString() @MaxLength(20) middleName?: string;
  @IsOptional() @IsString() @MaxLength(20) lastName?: string;
  @IsOptional() @ValidateNested() @Type(() => AddressDto) address?: AddressDto;
  @IsOptional() @IsString() @MaxLength(12) tin?: string;
}

export class WorkerDto {
  @IsString() @IsNotEmpty() @MaxLength(15) firstName: string;
  @IsOptional() @IsString() @MaxLength(15) middleName?: string;
  @IsString() @IsNotEmpty() @MaxLength(20) lastName: string;
  @ValidateNested() @Type(() => AddressDto) address: AddressDto;
  @IsBoolean() retirementPlan: boolean;
  @IsOptional() @IsString() @MaxLength(12) ssn?: string;
}

export class PaymentLabelDto {
  @IsIn(['bill-payment', 'vendor-payment', 'expense', 'bank-line']) kind: 'bill-payment' | 'vendor-payment' | 'expense' | 'bank-line';
  @IsString() @IsNotEmpty() id: string;
  @IsOptional() @IsIn(PAID_FOR) paidFor?: PaymentFor;
  @IsOptional() @IsIn(PAID_BY) paidBy?: PaidBy;
}

export class MerchantDto {
  @IsString() @IsNotEmpty() @MaxLength(500) merchant: string;
  @ValidateIf((o: MerchantDto) => o.vendorId !== null) @IsString() vendorId: string | null;
}

export class AccountLineDto {
  @IsString() @IsNotEmpty() accountId: string;
  @ValidateIf((o: AccountLineDto) => o.line !== null) @IsString() line: string | null;
}

export class AnswerDto {
  @IsIn(['941', '944', '940', 'NC-3', '1120']) form: '941' | '944' | '940' | 'NC-3' | '1120';
  @IsInt() quarter: number;
  @IsString() @IsNotEmpty() key: string;
  @Allow() value: unknown;
}

export class TemplateDto {
  @IsIn(['1099-NEC', '1099-MISC']) form: '1099-NEC' | '1099-MISC';
  @IsString() @MaxLength(100_000) text: string;
}

export class PayFileDto {
  @IsString() @MaxLength(5_000_000) text: string;
  @IsOptional() @IsObject() columns?: Record<string, string>;
}

export class PrepareDto {
  @IsIn(['1099-NEC', '1099-MISC', 'W-2', '941', '944', '940', 'NC-3', '1120']) form: FormName;
  @IsInt() quarter: number;
  @IsIn(['test', 'production']) system: FilingSystem;
}

export class ApproveDto {
  @IsString() @Length(64, 64) contentHash: string;
  @IsString() @IsNotEmpty() @MaxLength(100) name: string;
}

export class SentDto {
  @IsString() @IsNotEmpty() @MaxLength(100) receipt: string;
}

export class AgencyAnswerDto {
  @IsBoolean() accepted: boolean;
  @IsString() @MaxLength(2000) note: string;
}
