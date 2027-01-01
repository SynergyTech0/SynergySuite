import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SuiteAuthGuard } from '../auth/guards/suite-auth.guard';
import { TaxLibraryService } from './tax-library.service';

@ApiTags('tax-library')
@ApiBearerAuth()
@Controller('organizations/:organizationId/tax-library')
@UseGuards(SuiteAuthGuard)
export class TaxLibraryController {
  constructor(private readonly service: TaxLibraryService) {}

  @Get()
  @ApiOperation({ summary: 'Expense tax rules, and which ones fit each account' })
  rules(@Param('organizationId') org: string) {
    return this.service.forCompany(org);
  }

  @Get('proof')
  @ApiOperation({ summary: 'Bank lines and entries that have a receipt behind them' })
  proof(@Param('organizationId') org: string) {
    return this.service.proof(org);
  }
}
