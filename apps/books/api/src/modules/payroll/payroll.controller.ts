import { Controller, Get, Param, Query, SetMetadata, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PayrollRunStatus } from '@prisma/client';
import { ROLES_KEY, RolesGuard, UserRole } from '../auth/guards/roles.guard';
import { SuiteAuthGuard } from '../auth/guards/suite-auth.guard';
import { PayrollService } from './payroll.service';

@ApiTags('Payroll')
@ApiBearerAuth()
@Controller('organizations/:organizationId/payroll')
@UseGuards(SuiteAuthGuard, RolesGuard)
@SetMetadata(ROLES_KEY, [UserRole.ADMIN, UserRole.ACCOUNTANT])
export class PayrollController {
  constructor(private readonly payroll: PayrollService) {}

  @Get('runs')
  @ApiOperation({ summary: 'List past payroll runs; payroll itself is run in HR' })
  list(
    @Param('organizationId') organizationId: string,
    @Query('status') status?: string,
    @Query('year') year?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.payroll.list(organizationId, {
      status: status && status in PayrollRunStatus ? (status as PayrollRunStatus) : undefined,
      year: Number(year) || undefined,
      limit: Math.min(Number(limit) || 20, 200),
      offset: Number(offset) || undefined,
    });
  }

  @Get('runs/:runId')
  @ApiOperation({ summary: 'Get a past payroll run' })
  get(@Param('organizationId') organizationId: string, @Param('runId') runId: string) {
    return this.payroll.get(organizationId, runId);
  }
}
