import type { CurrentForecastDataset, CurrentForecastChartPoint } from './currentForecastDataset';
import type { ImpactChartPoint, ImpactChartResult } from './deliveryImpactChart';

/** Temporary coexistence with the legacy BL-based impact preview.
 * CF and the preview remain distinct until impacts are integrated into CF.
 */
export type WorkspaceForecastChartPoint = CurrentForecastChartPoint & Pick<ImpactChartPoint,
  'simulatedOptimistic' | 'simulatedRealistic' | 'simulatedPessimistic'>;

export function combineCurrentForecastAndImpactPreview(
  current: CurrentForecastDataset,
  impact: ImpactChartResult,
): WorkspaceForecastChartPoint[] {
  const cfPoints = current.chartData;
  const previewPoints = impact.chartData;
  const lastCF = cfPoints[cfPoints.length - 1];
  const lastPreview = previewPoints[previewPoints.length - 1];
  const length = Math.max(cfPoints.length, previewPoints.length);
  return Array.from({ length }, (_, i) => {
    const cf = cfPoints[i];
    const preview = previewPoints[i];
    // Each input contains the same immutable BL and actuals at overlapping sprints.
    // The longer input supplies BL/actual values beyond the shorter input's horizon.
    const base = cf ?? preview;
    const extendCF = !cf && current.forecastStatus === 'forecastable';
    const extendPreview = !preview && impact.completionSprints !== null;
    return {
      sprint: base.sprint, sprintNumber: base.sprintNumber,
      scope: base.scope, optimistic: base.optimistic, realistic: base.realistic,
      pessimistic: base.pessimistic, actual: base.actual,
      currentScope: current.scopeStoryPoints,
      currentOptimistic: cf ? cf.currentOptimistic : extendCF ? lastCF.currentOptimistic : null,
      currentRealistic: cf ? cf.currentRealistic : extendCF ? lastCF.currentRealistic : null,
      currentPessimistic: cf ? cf.currentPessimistic : extendCF ? lastCF.currentPessimistic : null,
      simulatedOptimistic: preview ? preview.simulatedOptimistic : extendPreview && impact.completionSprints?.optimistic !== null ? lastPreview.simulatedOptimistic : null,
      simulatedRealistic: preview ? preview.simulatedRealistic : extendPreview && impact.completionSprints?.realistic !== null ? lastPreview.simulatedRealistic : null,
      simulatedPessimistic: preview ? preview.simulatedPessimistic : extendPreview && impact.completionSprints?.pessimistic !== null ? lastPreview.simulatedPessimistic : null,
    };
  });
}
