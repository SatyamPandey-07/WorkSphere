import {
  CsvBuilder,
  escapeCSVField,
  triggerBrowserDownload,
} from "../csvBuilder";
import {
  WEB_VITALS_THRESHOLDS,
  type AggregatedWebVitals,
  type WebVitalMetricName,
} from "@/lib/webVitalsCollector";

/**
 * Generates an RFC-4180 compliant CSV report for Web Vitals percentiles and route breakdowns.
 */
export function generateWebVitalsCSV(data: AggregatedWebVitals): string {
  if (!data) return "";

  const builder = new CsvBuilder({
    lineDelimiter: "\r\n",
    sanitizeFormulas: true,
  });

  const timeRange = data.timeRange || "7d";
  const generatedAt = data.generatedAt || new Date().toISOString();
  const overallScore = Number.isFinite(data.overallScore)
    ? data.overallScore
    : 0;
  const totalSamples = Number.isFinite(data.totalSamples)
    ? data.totalSamples
    : 0;

  builder.addSectionHeader("GOOGLE WEB VITALS PERFORMANCE REPORT");
  builder.addRawLine(`Time Range,${escapeCSVField(timeRange)}`);
  builder.addRawLine(`Generated At,${escapeCSVField(generatedAt)}`);
  builder.addRawLine(`Overall Performance Score,${overallScore} / 100`);
  builder.addRawLine(`Total Evaluated Samples,${totalSamples}`);
  builder.addBlankLine();

  builder.addSectionHeader("CORE METRIC PERCENTILES & RATINGS");
  builder.addRawLine(
    "Metric,Unit,p50,p75 (Standard),p90,Rating,Sample Count,Good %,Needs Improvement %,Poor %",
  );
  const metricKeys: WebVitalMetricName[] = ["LCP", "INP", "CLS", "FCP", "TTFB"];
  for (const key of metricKeys) {
    const metric = data.metrics ? data.metrics[key] : undefined;
    if (metric) {
      const p50Val = Number.isFinite(metric.p50) ? metric.p50 : 0;
      const p75Val = Number.isFinite(metric.p75) ? metric.p75 : 0;
      const p90Val = Number.isFinite(metric.p90) ? metric.p90 : 0;

      const p50Str =
        key === "CLS" ? p50Val.toFixed(3) : Math.round(p50Val).toString();
      const p75Str =
        key === "CLS" ? p75Val.toFixed(3) : Math.round(p75Val).toString();
      const p90Str =
        key === "CLS" ? p90Val.toFixed(3) : Math.round(p90Val).toString();

      const unit = WEB_VITALS_THRESHOLDS[key]?.unit || "";
      const rating = metric.rating || "good";
      const sampleCount = metric.sampleCount ?? 0;
      const dist = metric.distribution || {
        good: 0,
        needsImprovement: 0,
        poor: 0,
      };

      builder.addRawLine(
        `${key},${escapeCSVField(unit)},${p50Str},${p75Str},${p90Str},${escapeCSVField(rating)},${sampleCount},${dist.good ?? 0}%,${dist.needsImprovement ?? 0}%,${dist.poor ?? 0}%`,
      );
    }
  }
  builder.addBlankLine();

  if (Array.isArray(data.routes) && data.routes.length > 0) {
    builder.addSectionHeader("ROUTE-LEVEL BREAKDOWN");
    builder.addRawLine("Route,Metric,p75 Value,Rating,Sample Count");
    for (const route of data.routes) {
      if (!route || !route.metrics) continue;
      for (const [mName, mSummary] of Object.entries(route.metrics)) {
        if (mSummary) {
          const p75Val = Number.isFinite(mSummary.p75) ? mSummary.p75 : 0;
          const p75Formatted =
            mName === "CLS" ? p75Val.toFixed(3) : Math.round(p75Val).toString();
          const rating = mSummary.rating || "good";
          const sampleCount = mSummary.sampleCount ?? 0;
          builder.addRawLine(
            `${escapeCSVField(route.route || "/")},${mName},${p75Formatted},${escapeCSVField(rating)},${sampleCount}`,
          );
        }
      }
    }
  }

  return builder.build();
}

/**
 * Triggers a client-side CSV download of Web Vitals metrics.
 */
export function downloadWebVitalsCSV(
  data: AggregatedWebVitals,
  filename?: string,
): Blob {
  const timeRange = data?.timeRange || "7d";
  const today = new Date().toISOString().slice(0, 10);
  const downloadFileName =
    filename || `worksphere-web-vitals-${timeRange}-${today}.csv`;

  const csvContent = generateWebVitalsCSV(data);
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  triggerBrowserDownload(blob, downloadFileName);
  return blob;
}
