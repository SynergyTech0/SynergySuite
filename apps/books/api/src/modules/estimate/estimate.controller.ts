import { Controller, Get, Post, Body, Param, Put, Delete, Query, Req } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { EstimateService } from './estimate.service';
import { ConvertEstimateDto, CreateEstimateDto, QuoteDefaultsDto, UpdateEstimateStatusDto } from './dto/create-estimate.dto';

@ApiTags('estimates')
@ApiBearerAuth()
@Controller('organizations/:organizationId/estimates')
export class EstimateController {
  constructor(private readonly estimateService: EstimateService) {}

  @Get('defaults')
  @ApiOperation({ summary: 'Default quote wording, validity and payment terms' })
  async getDefaults(@Param('organizationId') organizationId: string) {
    return this.estimateService.getDefaults(organizationId);
  }

  @Put('defaults')
  @ApiOperation({ summary: 'Change the default quote wording, validity and payment terms' })
  async updateDefaults(@Param('organizationId') organizationId: string, @Body() dto: QuoteDefaultsDto) {
    return this.estimateService.updateDefaults(organizationId, dto);
  }

  @Post()
  @ApiOperation({ summary: 'Create an estimate' })
  async createEstimate(
    @Param('organizationId') organizationId: string,
    @Body() dto: CreateEstimateDto,
    @Req() req: { user?: { email?: string } },
  ) {
    return this.estimateService.createEstimate(organizationId, dto, req.user?.email);
  }

  @Get(':estimateId')
  @ApiOperation({ summary: 'Get an estimate' })
  async getEstimate(
    @Param('organizationId') organizationId: string,
    @Param('estimateId') estimateId: string,
  ) {
    return this.estimateService.getEstimate(organizationId, estimateId);
  }

  @Get()
  @ApiOperation({ summary: 'List estimates' })
  async listEstimates(
    @Param('organizationId') organizationId: string,
    @Query('customerId') customerId?: string,
    @Query('status') status?: string,
  ) {
    return this.estimateService.getEstimates(organizationId, { customerId, status });
  }

  @Post(':estimateId/convert-to-invoice')
  @ApiOperation({ summary: 'Convert estimate to invoice' })
  async convertToInvoice(
    @Param('organizationId') organizationId: string,
    @Param('estimateId') estimateId: string,
    @Body() dto: ConvertEstimateDto,
  ) {
    return this.estimateService.convertToInvoice(organizationId, estimateId, dto);
  }

  @Put(':estimateId/status')
  @ApiOperation({ summary: 'Update estimate status' })
  async updateStatus(
    @Param('organizationId') organizationId: string,
    @Param('estimateId') estimateId: string,
    @Body() dto: UpdateEstimateStatusDto,
  ) {
    return this.estimateService.updateEstimateStatus(organizationId, estimateId, dto);
  }

  @Delete(':estimateId')
  @ApiOperation({ summary: 'Delete an estimate' })
  async deleteEstimate(
    @Param('organizationId') organizationId: string,
    @Param('estimateId') estimateId: string,
  ) {
    return this.estimateService.deleteEstimate(organizationId, estimateId);
  }
}
