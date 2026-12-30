import { BankMatchCorrectionBody, BankMatchCorrectionQuery, MisResolveBody } from '@kbs/shared';
import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';

import type { Actor } from '../../common/actor';
import { Audited, CurrentActor, Idempotent, RequirePermission } from '../../common/decorators';

import { MisJobsService } from './mis-jobs.service';
import { MisMatchCorrectionService } from './mis-match-correction.service';
import { MisPipelineService } from './mis-pipeline.service';

/** F-503 preview, F-504 resolution, F-505 apply. */
@Controller()
export class MisPipelineController {
  constructor(
    private readonly svc: MisPipelineService,
    private readonly jobs: MisJobsService,
    private readonly corrections: MisMatchCorrectionService,
  ) {}

  /** F-508: batches above `mis.asyncRowThreshold` return `{ queued: true, job }` and run in the background. */
  @Get('mis/batches/:id/job')
  @RequirePermission('MIS_IMPORT')
  job(@Param('id') id: string) {
    return this.jobs.status(id);
  }

  @Post('mis/batches/:id/preview')
  @RequirePermission('MIS_IMPORT')
  @Audited({ action: 'misBatch.preview', entityType: 'MisImportBatch', entityIdFrom: 'params.id' })
  async preview(@CurrentActor() actor: Actor, @Param('id') id: string) {
    if (await this.jobs.isLarge(id)) return this.jobs.trigger(actor, id, 'PREVIEW');
    return this.svc.preview(id);
  }

  @Post('mis/batches/:id/apply')
  @RequirePermission('MIS_IMPORT')
  @Idempotent()
  @Audited({ action: 'misBatch.apply', entityType: 'MisImportBatch', entityIdFrom: 'params.id' })
  async apply(@CurrentActor() actor: Actor, @Param('id') id: string) {
    if (await this.jobs.isLarge(id)) return this.jobs.trigger(actor, id, 'APPLY');
    return this.jobs.applyNow(actor, id);
  }

  @Post('mis/rows/:id/resolve')
  @RequirePermission('MIS_RESOLVE')
  @Idempotent()
  @Audited({ action: 'misRow.resolve', entityType: 'MisRow', entityIdFrom: 'params.id' })
  resolve(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() raw: unknown) {
    return this.svc.resolve(actor, id, MisResolveBody.parse(raw));
  }

  /** F-831: what correcting this lead's bank match would do; writes nothing. */
  @Get('leads/:id/bank-match-correction')
  @RequirePermission('MIS_RESOLVE')
  correctionPreview(@Param('id') id: string, @Query() raw: unknown) {
    return this.corrections.preview(id, BankMatchCorrectionQuery.parse(raw).toLead);
  }

  @Post('leads/:id/bank-match-correction')
  @RequirePermission('MIS_RESOLVE')
  @Idempotent()
  @Audited({ action: 'lead.bankMatchCorrected', entityType: 'Lead', entityIdFrom: 'params.id' })
  correctMatch(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() raw: unknown) {
    return this.corrections.correct(actor, id, BankMatchCorrectionBody.parse(raw));
  }

  @Get('leads/:id/mis-history')
  @RequirePermission('LEAD_READ_OWN', 'LEAD_READ_TEAM', 'LEAD_READ_ALL')
  history(@CurrentActor() actor: Actor, @Param('id') id: string) {
    return this.svc.leadHistory(actor, id);
  }
}
