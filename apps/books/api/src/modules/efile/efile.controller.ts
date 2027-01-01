import { ArgumentsHost, Body, Catch, Controller, ExceptionFilter, Get, HttpCode, Param, ParseIntPipe, Post, Put, Query, Req, Res, SetMetadata, StreamableFile, UseFilters, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ROLES_KEY, RolesGuard, UserRole } from '../auth/guards/roles.guard';
import { SuiteAuthGuard } from '../auth/guards/suite-auth.guard';
import { AccountLineDto, AgencyAnswerDto, AnswerDto, ApproveDto, FilerDto, MerchantDto, PayeeDto, PayFileDto, PaymentLabelDto, PrepareDto, SentDto, TemplateDto, WorkerDto } from './efile.dto';
import { FilingError } from './lib/filing-steps';
import { Filings, type Person } from './lib/filings';
import { rulesFor } from './lib/rules';

type Authed = { user: { id: string; firstName: string; lastName: string; role: string } };

const who = (req: Authed): Person => ({ userId: req.user.id, name: `${req.user.firstName} ${req.user.lastName}`.trim(), role: req.user.role });

const AdminOnly = () => SetMetadata(ROLES_KEY, [UserRole.ADMIN]);

@Catch(FilingError)
export class FilingErrorFilter implements ExceptionFilter {
  catch(error: FilingError, host: ArgumentsHost): void {
    host.switchToHttp().getResponse<Response>().status(400).json({ statusCode: 400, message: error.message });
  }
}

@ApiTags('tax filings')
@ApiBearerAuth()
@Controller('organizations/:organizationId/efile')
@UseGuards(SuiteAuthGuard, RolesGuard)
@UseFilters(FilingErrorFilter)
@SetMetadata(ROLES_KEY, [UserRole.ADMIN, UserRole.ACCOUNTANT])
export class EfileController {
  constructor(private readonly filings: Filings) {}

  private year(year: number): number {
    try {
      return rulesFor(year).year;
    } catch (e) {
      throw new FilingError((e as Error).message);
    }
  }

  @Get('filer')
  @ApiOperation({ summary: 'The company’s own filing details, with tax numbers masked' })
  async filer(@Param('organizationId') org: string) {
    return { filer: await this.filings.filer(org) };
  }

  @Put('filer')
  @AdminOnly()
  @ApiOperation({ summary: 'Change the company’s filing details' })
  async saveFiler(@Param('organizationId') org: string, @Body() dto: FilerDto, @Req() req: Authed) {
    await this.filings.saveFiler(org, dto, who(req));
    return { filer: await this.filings.filer(org) };
  }

  @Get('payees')
  @ApiOperation({ summary: 'Vendors with their W-9 details, tax numbers masked' })
  payees(@Param('organizationId') org: string) {
    return this.filings.payees(org);
  }

  @Put('payees/:vendorId')
  @ApiOperation({ summary: 'Save a vendor’s W-9 details' })
  async savePayee(@Param('organizationId') org: string, @Param('vendorId') vendorId: string, @Body() dto: PayeeDto, @Req() req: Authed) {
    await this.filings.savePayee(org, vendorId, dto, who(req));
    return { ok: true };
  }

  @Put('payments')
  @ApiOperation({ summary: 'Say what a vendor payment was for and how it was paid' })
  async labelPayment(@Param('organizationId') org: string, @Body() { kind, id, ...label }: PaymentLabelDto, @Req() req: Authed) {
    await this.filings.labelPayment(org, kind, id, label, who(req));
    return { ok: true };
  }

  @Put('merchants')
  @ApiOperation({ summary: 'Tie payments without a vendor to one, or say they need no 1099' })
  async tieMerchant(@Param('organizationId') org: string, @Body() dto: MerchantDto, @Req() req: Authed) {
    await this.filings.tieMerchant(org, dto.merchant, dto.vendorId, who(req));
    return { ok: true };
  }

  @Put('account-lines')
  @ApiOperation({ summary: 'Pick the return line for an account' })
  async mapAccount(@Param('organizationId') org: string, @Body() dto: AccountLineDto, @Req() req: Authed) {
    await this.filings.mapAccount(org, dto.accountId, dto.line, who(req));
    return { ok: true };
  }

  @Get(':year/1099')
  @ApiOperation({ summary: 'Who needs a 1099 and why' })
  report1099(@Param('organizationId') org: string, @Param('year', ParseIntPipe) year: number) {
    return this.filings.report1099(org, this.year(year));
  }

  @Get(':year/workers')
  @ApiOperation({ summary: 'People paid in the year, Social Security numbers masked' })
  workers(@Param('organizationId') org: string, @Param('year', ParseIntPipe) year: number) {
    return this.filings.workers(org, this.year(year));
  }

  @Put('workers/:employeeId')
  @ApiOperation({ summary: 'Save a worker’s W-2 details' })
  async saveWorker(@Param('organizationId') org: string, @Param('employeeId') employeeId: string, @Body() dto: WorkerDto, @Req() req: Authed) {
    await this.filings.saveWorker(org, employeeId, dto, who(req));
    return { ok: true };
  }

  @Post('pay')
  @HttpCode(200)
  @ApiOperation({ summary: 'Import paychecks from a payroll export' })
  async importPay(@Param('organizationId') org: string, @Body() dto: PayFileDto, @Req() req: Authed) {
    const { statements, problems, unusedColumns } = await this.filings.importPay(org, dto.text, dto.columns ?? {}, who(req));
    return { imported: problems.length ? 0 : statements.length, problems, unusedColumns };
  }

  @Get(':year/w2')
  @ApiOperation({ summary: 'W-2 figures by worker' })
  w2s(@Param('organizationId') org: string, @Param('year', ParseIntPipe) year: number) {
    return this.filings.w2s(org, this.year(year));
  }

  @Get(':year/941')
  @ApiOperation({ summary: 'Form 941 figures for a quarter' })
  form941(@Param('organizationId') org: string, @Param('year', ParseIntPipe) year: number, @Query('quarter', ParseIntPipe) quarter: number) {
    if (![1, 2, 3, 4].includes(quarter)) throw new FilingError('Pick a quarter.');
    return this.filings.form941(org, this.year(year), quarter as 1 | 2 | 3 | 4);
  }

  @Get(':year/944')
  @ApiOperation({ summary: 'Form 944 figures for the year' })
  form944(@Param('organizationId') org: string, @Param('year', ParseIntPipe) year: number) {
    return this.filings.form944(org, this.year(year));
  }

  @Get(':year/940')
  @ApiOperation({ summary: 'Form 940 figures' })
  form940(@Param('organizationId') org: string, @Param('year', ParseIntPipe) year: number) {
    return this.filings.form940(org, this.year(year));
  }

  @Get(':year/official/:form')
  @ApiOperation({ summary: 'The IRS’s own form filled in, to read, sign and mail' })
  async official(
    @Param('organizationId') org: string,
    @Param('year', ParseIntPipe) year: number,
    @Param('form') form: string,
    @Res({ passthrough: true }) res: Response,
    @Query('quarter') quarter?: string,
  ) {
    const { name, data } = await this.filings.officialForm(org, form, this.year(year), Number(quarter) || 0);
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    return new StreamableFile(data, { type: 'application/pdf', disposition: `inline; filename="${name}"` });
  }

  @Get(':year/nc3')
  @ApiOperation({ summary: 'North Carolina yearly withholding figures' })
  nc3(@Param('organizationId') org: string, @Param('year', ParseIntPipe) year: number) {
    return this.filings.nc3(org, this.year(year));
  }

  @Get(':year/1120')
  @ApiOperation({ summary: 'Form 1120 and North Carolina figures from the ledger' })
  form1120(@Param('organizationId') org: string, @Param('year', ParseIntPipe) year: number) {
    return this.filings.form1120(org, this.year(year));
  }

  @Get('account-lines')
  @ApiOperation({ summary: 'Ledger accounts and the return line picked for each' })
  accounts(@Param('organizationId') org: string) {
    return this.filings.accountLines(org);
  }

  @Get(':year/answers')
  @ApiOperation({ summary: 'Answers given so far for one form' })
  answers(@Param('organizationId') org: string, @Param('year', ParseIntPipe) year: number, @Query('form') form: string, @Query('quarter') quarter?: string) {
    return this.filings.answersFor(org, form, this.year(year), Number(quarter) || 0);
  }

  @Put(':year/answers')
  @ApiOperation({ summary: 'Answer a question the ledger cannot' })
  async answer(@Param('organizationId') org: string, @Param('year', ParseIntPipe) year: number, @Body() dto: AnswerDto, @Req() req: Authed) {
    await this.filings.saveAnswer(org, dto.form, this.year(year), dto.quarter, dto.key, dto.value, who(req));
    return { ok: true };
  }

  @Put(':year/templates')
  @ApiOperation({ summary: 'Store the IRS’s own 1099 template for the year' })
  async template(@Param('organizationId') org: string, @Param('year', ParseIntPipe) year: number, @Body() dto: TemplateDto, @Req() req: Authed) {
    await this.filings.saveTemplate(org, dto.form, this.year(year), dto.text, who(req));
    return { ok: true };
  }

  @Get(':year/filings')
  @ApiOperation({ summary: 'Filings prepared for the year' })
  list(@Param('organizationId') org: string, @Param('year', ParseIntPipe) year: number) {
    return this.filings.list(org, year);
  }

  @Post(':year/filings')
  @ApiOperation({ summary: 'Freeze the figures for review; nothing is sent' })
  async prepare(@Param('organizationId') org: string, @Param('year', ParseIntPipe) year: number, @Body() dto: PrepareDto, @Req() req: Authed) {
    const { id } = await this.filings.prepareFiling(org, dto.form, this.year(year), dto.quarter, dto.system, who(req));
    return this.filings.view(org, id);
  }

  @Get('filings/:id')
  @ApiOperation({ summary: 'One filing and the figures it froze' })
  view(@Param('organizationId') org: string, @Param('id') id: string) {
    return this.filings.view(org, id);
  }

  @Post('filings/:id/approve')
  @HttpCode(200)
  @AdminOnly()
  @ApiOperation({ summary: 'Approve the exact figures on screen' })
  async approve(@Param('organizationId') org: string, @Param('id') id: string, @Body() dto: ApproveDto, @Req() req: Authed) {
    await this.filings.approveFiling(org, id, dto.contentHash, dto.name, who(req));
    return this.filings.view(org, id);
  }

  @Get('filings/:id/files')
  @AdminOnly()
  @ApiOperation({ summary: 'The approved file to upload to the agency' })
  async files(@Param('organizationId') org: string, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    res.set('Cache-Control', 'private, no-store');
    return this.filings.filesToSend(org, id);
  }

  @Post('filings/:id/sent')
  @HttpCode(200)
  @AdminOnly()
  @ApiOperation({ summary: 'Record the agency’s receipt number' })
  async sent(@Param('organizationId') org: string, @Param('id') id: string, @Body() dto: SentDto) {
    await this.filings.recordSent(org, id, dto.receipt);
    return this.filings.view(org, id);
  }

  @Post('filings/:id/answer')
  @HttpCode(200)
  @AdminOnly()
  @ApiOperation({ summary: 'Record whether the agency accepted it' })
  async agencyAnswer(@Param('organizationId') org: string, @Param('id') id: string, @Body() dto: AgencyAnswerDto) {
    await this.filings.recordAnswer(org, id, dto.accepted, dto.note);
    return this.filings.view(org, id);
  }
}
