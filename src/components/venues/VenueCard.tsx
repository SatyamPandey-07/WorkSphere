'use client';

import React from 'react';
import Link from 'next/link';
import { Star, Wifi, Volume2, Plug, MapPin } from 'lucide-react';
import { formatVenueRatingBadge } from '@/lib/venues/ratingAggregator';

export interface VenueCardData {
  id: string;
  slug?: string;
  name: string;
  address?: string | null;
  rating?: number | null;
  reviewCount?: number | null;
  wifiSpeedMbps?: number | null;
  noiseDb?: number | null;
  outletDensity?: number | null;
  hourlyRateInr?: number | null;
}

export interface VenueCardProps {
  venue: VenueCardData;
  className?: string;
}

export function VenueCard({ venue, className = '' }: VenueCardProps) {
  const ratingBadgeText = formatVenueRatingBadge(venue.rating, venue.reviewCount);
  const hasReviews = ratingBadgeText !== 'New';
  const href = `/venues/${encodeURIComponent(venue.slug ?? venue.id)}`;

  return (
    <Link
      href={href}
      data-testid={`venue-card-${venue.id}`}
      className={`group flex flex-col justify-between rounded-2xl border border-zinc-800 bg-zinc-950/90 p-4 transition-all hover:border-violet-500/50 hover:bg-zinc-900/90 focus:outline-none focus:ring-2 focus:ring-violet-400 ${className}`}
    >
      <div>
        {/* Header: Venue Title & Safe Rating Badge ("New" when 0 reviews) */}
        <div className="flex items-start justify-between gap-3">
          <h3 className="line-clamp-1 text-sm font-semibold text-zinc-100 group-hover:text-white">
            {venue.name}
          </h3>

          <span
            data-testid="venue-rating-badge"
            className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-0.5 text-xs font-medium ${hasReviews
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                : 'border-violet-500/30 bg-violet-500/10 text-violet-300'
              }`}
          >
            <Star
              aria-hidden="true"
              className={`h-3 w-3 ${hasReviews ? 'fill-amber-400 text-amber-400' : 'text-violet-400'
                }`}
            />
            <span>{ratingBadgeText}</span>
            {hasReviews && typeof venue.reviewCount === 'number' && (
              <span className="text-[11px] text-zinc-400">({venue.reviewCount})</span>
            )}
          </span>
        </div>

        {venue.address && (
          <p className="mt-1.5 flex items-center gap-1.5 text-xs text-zinc-400">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
            <span className="truncate">{venue.address}</span>
          </p>
        )}
      </div>

      {/* Telemetry Pills */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 pt-3 text-[11px] text-zinc-300">
        <div className="flex items-center gap-2">
          {typeof venue.wifiSpeedMbps === 'number' && (
            <span className="inline-flex items-center gap-1 rounded-md bg-zinc-900 px-2 py-0.5 font-mono text-emerald-300">
              <Wifi className="h-3 w-3" />
              {venue.wifiSpeedMbps} Mbps
            </span>
          )}
          {typeof venue.noiseDb === 'number' && (
            <span className="inline-flex items-center gap-1 rounded-md bg-zinc-900 px-2 py-0.5 font-mono text-zinc-300">
              <Volume2 className="h-3 w-3 text-zinc-400" />
              {venue.noiseDb} dB
            </span>
          )}
          {typeof venue.outletDensity === 'number' && (
            <span className="inline-flex items-center gap-1 rounded-md bg-zinc-900 px-2 py-0.5 font-mono text-zinc-300">
              <Plug className="h-3 w-3 text-zinc-400" />
              {venue.outletDensity}/5
            </span>
          )}
        </div>

        {typeof venue.hourlyRateInr === 'number' && (
          <span className="font-mono font-medium text-zinc-200">
            INR {venue.hourlyRateInr}/hr
          </span>
        )}
      </div>
    </Link>
  );
}