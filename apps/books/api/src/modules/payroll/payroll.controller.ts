import { ArgumentsHost, Body, Catch, Controller, Delete, ExceptionFilter, Get, Headers, HttpCode, Param, Patch, Post, Put, Query, Req, Res, SetMetadata, UnauthorizedException, UseFilters, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeController, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ROLES_KEY, RolesGuard, UserRole } from '../auth/guards/roles.guard';
import { Public, SuiteAuthGuard } from '../auth/guards/suite-auth.guard';
import { Filings } from '../efile/lib/filings';
import { SvcService, svcAuthorized } from '../svc/svc.service';
import { PayrollError, type Input } from './lib/parse';
import { Payroll } from './lib/payroll';

type Authed = { user: { id: string } };

const AdminOnly = () => SetMetadata(ROLES_KEY, [UserRole.ADMIN]);

@Catch(PayrollError)
export class PayrollErrorFilter implements ExceptionFilter {
  catch(error: PayrollError, host: ArgumentsHost): void {
    host.switchToHttp().getResponse<Response>().status(error.status).json({ statusCode: error.status, message: error.message });
  }
}

@ApiTags('Payroll')
@ApiBearerAuth()
@Controller('organizations/:organizationId/payroll')
@UseGuards(SuiteAuthGuard, RolesGuard)
@UseFilters(PayrollErrorFilter)
@SetMetadata(ROLES_KEY, [UserRole.ADMIN, UserRole.ACCOUNTANT])
export class PayrollController {
  constructor(
    private readonly payroll: Payroll,
    private readonly filings: Filings,
  ) {}

  @Get('settings')
  @ApiOperation({ summary: 'Pay schedule, ledger accounts and the bank’s direct deposit details' })
  settings(@Param('organizationId') org: string) {
    return this.payroll.settings(org);
  }

  @Put('settings')
  @AdminOnly()
  @ApiOperation({ summary: 'Change payroll settings' })
  saveSettings(@Param('organizationId') org: string, @Body() body: Input, @Req() req: Authed) {
    return this.payroll.saveSettings(org, body, req.user.id);
  }

  @Get('people')
  @ApiOperation({ summary: 'People and how each is paid; bank accounts show their last four digits' })
  people(@Param('organizationId') org: string) {
    return this.payroll.people(org);
  }

  @Post('people')
  @ApiOperation({ summary: 'Add someone who is not in HR' })
  addPerson(@Param('organizationId') org: string, @Body() body: Input, @Req() req: Authed) {
    return this.payroll.addPerson(org, body, req.user.id);
  }

  @Post('people/refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Take names, titles and dates from HR' })
  refresh(@Param('organizationId') org: string, @Req() req: Authed) {
    return this.payroll.refreshPeople(org, req.user.id);
  }

  @Get('people/:id/tax-details')
  @ApiOperation({ summary: 'The name, address and masked Social Security number for the W-2' })
  async taxDetails(@Param('organizationId') org: string, @Param('id') id: string) {
    const person = (await this.payroll.people(org)).find((p) => p.id === id);
    if (!person) throw new PayrollError('That person is not in payroll.', 404);
    return { employeeId: person.workerKey, name: person.name, ...(await this.filings.worker(org, person.workerKey)) };
  }

  @Put('people/:id/setup')
  @AdminOnly()
  @ApiOperation({ summary: 'Pay, Form W-4 and state withholding' })
  saveSetup(@Param('organizationId') org: string, @Param('id') id: string, @Body() body: Input, @Req() req: Authed) {
    return this.payroll.saveSetup(org, id, body, req.user.id);
  }

  @Put('people/:id/bank')
  @AdminOnly()
  @ApiOperation({ summary: 'Bank account for direct deposit, stored encrypted' })
  saveBank(@Param('organizationId') org: string, @Param('id') id: string, @Body() body: Input, @Req() req: Authed) {
    return this.payroll.saveBank(org, id, body, req.user.id);
  }

  @Post('people/:id/deductions')
  @AdminOnly()
  @ApiOperation({ summary: 'Add a deduction' })
  addDeduction(@Param('organizationId') org: string, @Param('id') id: string, @Body() body: Input, @Req() req: Authed) {
    return this.payroll.addDeduction(org, id, body, req.user.id);
  }

  @Put('people/:id/deductions/:deductionId')
  @AdminOnly()
  @ApiOperation({ summary: 'Change a deduction' })
  changeDeduction(@Param('organizationId') org: string, @Param('id') id: string, @Param('deductionId') deductionId: string, @Body() body: Input, @Req() req: Authed) {
    return this.payroll.changeDeduction(org, id, deductionId, body, req.user.id);
  }

  @Delete('people/:id/deductions/:deductionId')
  @AdminOnly()
  @ApiOperation({ summary: 'Stop a deduction; past pay stubs keep it' })
  endDeduction(@Param('organizationId') org: string, @Param('id') id: string, @Param('deductionId') deductionId: string, @Req() req: Authed) {
    return this.payroll.changeDeduction(org, id, deductionId, null, req.user.id);
  }

  @Get('runs')
  @ApiOperation({ summary: 'Pay runs, newest first' })
  runs(@Param('organizationId') org: string) {
    return this.payroll.runs(org);
  }

  @Post('runs')
  @ApiOperation({ summary: 'Start a draft pay run' })
  createRun(@Param('organizationId') org: string, @Body() body: Input, @Req() req: Authed) {
    return this.payroll.createRun(org, body, req.user.id);
  }

  @Get('runs/:id')
  @ApiOperation({ summary: 'One pay run and its paychecks' })
  run(@Param('organizationId') org: string, @Param('id') id: string) {
    return this.payroll.run(org, id);
  }

  @Post('runs/:id/recalculate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Work a draft out again from current pay details' })
  async recalculate(@Param('organizationId') org: string, @Param('id') id: string, @Req() req: Authed) {
    await this.payroll.recalculate(org, id, req.user.id);
    return this.payroll.run(org, id);
  }

  @Post('runs/:id/approve')
  @HttpCode(200)
  @AdminOnly()
  @ApiOperation({ summary: 'Lock the figures' })
  async approve(@Param('organizationId') org: string, @Param('id') id: string, @Req() req: Authed) {
    await this.payroll.approve(org, id, req.user.id);
    return this.payroll.run(org, id);
  }

  @Post('runs/:id/reopen')
  @HttpCode(200)
  @AdminOnly()
  @ApiOperation({ summary: 'Send an approved run back to draft' })
  async reopen(@Param('organizationId') org: string, @Param('id') id: string, @Req() req: Authed) {
    await this.payroll.reopen(org, id, req.user.id);
    return this.payroll.run(org, id);
  }

  @Post('runs/:id/void')
  @HttpCode(200)
  @AdminOnly()
  @ApiOperation({ summary: 'Void a run that was never paid' })
  async void(@Param('organizationId') org: string, @Param('id') id: string, @Req() req: Authed) {
    await this.payroll.void(org, id, req.user.id);
    return this.payroll.run(org, id);
  }

  @Post('runs/:id/pay')
  @HttpCode(200)
  @AdminOnly()
  @ApiOperation({ summary: 'Mark a run paid and post it to the ledger; no money moves' })
  async pay(@Param('organizationId') org: string, @Param('id') id: string, @Req() req: Authed) {
    await this.payroll.pay(org, id, req.user.id);
    return this.payroll.run(org, id);
  }

  @Post('runs/:id/post')
  @HttpCode(200)
  @AdminOnly()
  @ApiOperation({ summary: 'Try the ledger entry again' })
  async post(@Param('organizationId') org: string, @Param('id') id: string, @Req() req: Authed) {
    await this.payroll.post(org, id, req.user.id);
    return this.payroll.run(org, id);
  }

  @Get('runs/:id/deposit')
  @ApiOperation({ summary: 'Who the direct deposit file pays and what is missing' })
  deposit(@Param('organizationId') org: string, @Param('id') id: string) {
    return this.payroll.deposit(org, id);
  }

  @Post('runs/:id/deposit-file')
  @HttpCode(200)
  @AdminOnly()
  @ApiOperation({ summary: 'The direct deposit file to upload to your bank' })
  async depositFile(@Param('organizationId') org: string, @Param('id') id: string, @Req() req: Authed, @Res({ passthrough: true }) res: Response) {
    res.set('Cache-Control', 'private, no-store');
    return this.payroll.depositFile(org, id, req.user.id);
  }

  @Patch('paychecks/:id')
  @ApiOperation({ summary: 'Change hours or add a bonus in a draft' })
  async changeHours(@Param('organizationId') org: string, @Param('id') id: string, @Body() body: Input, @Req() req: Authed) {
    await this.payroll.changeHours(org, id, body, req.user.id);
    return { ok: true };
  }

  @Delete('paychecks/:id')
  @ApiOperation({ summary: 'Take someone out of a draft' })
  async removeCheck(@Param('organizationId') org: string, @Param('id') id: string, @Req() req: Authed) {
    await this.payroll.removeCheck(org, id, req.user.id);
    return { ok: true };
  }

  @Get('paychecks/:id/stub')
  @ApiOperation({ summary: 'A pay stub with year-to-date totals' })
  stub(@Param('organizationId') org: string, @Param('id') id: string) {
    return this.payroll.stub(org, id);
  }

  @Get('w2/:year/:employeeId')
  @ApiOperation({ summary: 'A worker’s W-2 copy, once the real W-2 filing is approved' })
  async w2(@Param('organizationId') org: string, @Param('year') year: string, @Param('employeeId') employeeId: string) {
    const copy = await this.filings.w2Copy(org, Number(year), employeeId);
    if (!copy) throw new PayrollError(`Approve the real ${Number(year)} W-2 filing first. The copies use its figures.`, 404);
    return copy;
  }
}

@ApiExcludeController()
@Public()
@UseFilters(PayrollErrorFilter)
@Controller('svc/payroll')
export class PayrollSvcController {
  constructor(
    private readonly payroll: Payroll,
    private readonly filings: Filings,
    private readonly svc: SvcService,
  ) {}

  private async company(auth: string | undefined, email: string | undefined): Promise<{ org: string; email: string }> {
    if (!svcAuthorized(auth)) throw new UnauthorizedException();
    if (!email?.includes('@')) throw new PayrollError('email is required.');
    return { org: await this.svc.organizationFor(), email };
  }

  @Get('stubs')
  async stubs(@Headers('authorization') auth: string | undefined, @Query('email') who?: string) {
    const { org, email } = await this.company(auth, who);
    const year = new Date().getUTCFullYear();
    const years = [year, year - 1, year - 2];
    const person = await this.payroll.personByEmail(org, email);
    const copies = await Promise.all(years.map(async (y) => ({ year: y, ready: !!person && !!(await this.filings.w2Copy(org, y, person.workerKey)) })));
    return { stubs: await this.payroll.ownStubs(org, email, years), w2Years: copies.filter((c) => c.ready).map((c) => c.year) };
  }

  @Get('stubs/:id')
  async stub(@Headers('authorization') auth: string | undefined, @Param('id') id: string, @Query('email') who?: string) {
    const { org, email } = await this.company(auth, who);
    return this.payroll.stub(org, id, email);
  }

  @Get('w2/:year')
  async w2(@Headers('authorization') auth: string | undefined, @Param('year') year: string, @Query('email') who?: string) {
    const { org, email } = await this.company(auth, who);
    const person = await this.payroll.personByEmail(org, email);
    const copy = person && (await this.filings.w2Copy(org, Number(year), person.workerKey));
    if (!copy) throw new PayrollError('That W-2 is not ready.', 404);
    return copy;
  }
}
