import React from 'react';
import { render, screen } from '@testing-library/react';
import {
    recalculateVenueRating,
    computeRatingSummaryFromReviews,
    formatVenueRatingBadge,
} from '@/lib/venues/ratingAggregator';
import { VenueCard } from '@/components/venues/VenueCard';
import { prisma } from '@/lib/prisma';

jest.mock('@/lib/prisma', () => ({
    prisma: {
        review: {
            findMany: jest.fn(),
        },
        venue: {
            update: jest.fn(),
        },
    },
}));

const mockedFindManyReviews = prisma.review.findMany as jest.Mock;
const mockedUpdateVenue = prisma.venue.update as jest.Mock;

describe('Venue Rating Aggregator & VenueCard Badge (Zero-Review NaN Fix)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    test('resets averageRating to null and reviewCount to 0 when sole review is deleted by moderator', async () => {
        mockedFindManyReviews.mockResolvedValueOnce([]);
        mockedUpdateVenue.mockResolvedValueOnce({
            id: 'venue-bavdhan-01',
            rating: null,
            reviewCount: 0,
        });

        const summary = await recalculateVenueRating('venue-bavdhan-01');

        expect(summary).toEqual({
            venueId: 'venue-bavdhan-01',
            averageRating: null,
            reviewCount: 0,
        });
        expect(Number.isNaN(summary.averageRating)).toBe(false);

        expect(mockedUpdateVenue).toHaveBeenCalledWith({
            where: { id: 'venue-bavdhan-01' },
            data: {
                rating: null,
                reviewCount: 0,
            },
        });
    });

    test('computes rounded 1-decimal average rating when valid reviews exist', async () => {
        mockedFindManyReviews.mockResolvedValueOnce([
            { rating: 5 },
            { rating: 4 },
            { rating: 5 },
        ]);
        mockedUpdateVenue.mockResolvedValueOnce({});

        const summary = await recalculateVenueRating('venue-kp-02');

        expect(summary).toEqual({
            venueId: 'venue-kp-02',
            averageRating: 4.7,
            reviewCount: 3,
        });
    });

    test('formatVenueRatingBadge returns "New" for zero reviews, null, or NaN', () => {
        expect(formatVenueRatingBadge(null, 0)).toBe('New');
        expect(formatVenueRatingBadge(0, 0)).toBe('New');
        expect(formatVenueRatingBadge(Number.NaN, 0)).toBe('New');
        expect(formatVenueRatingBadge(Number.NaN, 1)).toBe('New');
        expect(formatVenueRatingBadge(4.8, 12)).toBe('4.8');
    });

    test('VenueCard renders "New" instead of "NaN" when venue has 0 reviews', () => {
        render(
            <VenueCard
                venue={{
                    id: 'venue-bavdhan-01',
                    name: 'Third Wave Coffee Bavdhan',
                    address: 'Bavdhan, Pune',
                    rating: null,
                    reviewCount: 0,
                    wifiSpeedMbps: 145,
                    noiseDb: 46,
                }}
            />
        );

    const badge = screen.getByTestId('venue-rating-badge');
    expect(badge).toHaveTextContent('New');
        expect(badge.textContent).not.toContain('NaN');
    });
});