import 'package:flutter/material.dart';
import '../domain/nomad_passport.dart';

class NomadPassportGallery extends StatelessWidget {
  const NomadPassportGallery({
    super.key,
    this.stamps = const [],
    this.streaks = const [],
    this.badges = const [],
    this.isLoading = false,
    this.onRefresh,
  });

  final List<CountryStamp> stamps;
  final List<StreakCredential> streaks;
  final List<AchievementBadge> badges;
  final bool isLoading;

  /// Reloads stamps, streaks, and badges from the parent data source.
  final Future<void> Function()? onRefresh;

  bool get _isEmpty => stamps.isEmpty && streaks.isEmpty && badges.isEmpty;

  Widget _withRefresh(Widget child) {
    final refresh = onRefresh;
    return refresh == null ? child : RefreshIndicator(onRefresh: refresh, child: child);
  }

  @override
  Widget build(BuildContext context) {
    if (isLoading) {
      return const _NomadPassportSkeleton();
    }

    if (_isEmpty) {
      return _withRefresh(LayoutBuilder(
        builder: (context, constraints) => ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          children: [
            SizedBox(
              height: constraints.maxHeight,
              child: Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.explore_outlined, size: 48),
              const SizedBox(height: 12),
              Text(
                'No passport stamps or badges yet.',
                style: Theme.of(context).textTheme.titleMedium,
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 6),
              const Text(
                'Check in at workspaces to earn country stamps, streaks, and badges.',
                textAlign: TextAlign.center,
              ),
            ],
          ),
        ),
              ),
            ),
          ],
        ),
      ));
    }

    return _withRefresh(ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(16),
      children: [
        Text(
          'Nomad Passport Stamps',
          style: Theme.of(context).textTheme.titleMedium,
        ),
        const SizedBox(height: 8),
        if (stamps.isEmpty)
          const Text('No country stamps earned yet.')
        else
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: stamps
                .map(
                  (stamp) => Chip(
                    avatar: CircleAvatar(
                      child: Text(
                        stamp.countryCode.toUpperCase(),
                        style: const TextStyle(fontSize: 10),
                      ),
                    ),
                    label: Text(
                      stamp.city != null && stamp.city!.isNotEmpty
                          ? '${stamp.countryName} • ${stamp.city}'
                          : stamp.countryName,
                    ),
                  ),
                )
                .toList(),
          ),
        const SizedBox(height: 20),
        Text(
          'Streak Credentials',
          style: Theme.of(context).textTheme.titleMedium,
        ),
        const SizedBox(height: 8),
        if (streaks.isEmpty)
          const Text('No streak credentials yet.')
        else
          ...streaks.map(
            (streak) => Card(
              margin: const EdgeInsets.only(bottom: 8),
              child: ListTile(
                leading: Icon(
                  Icons.local_fire_department,
                  color: streak.isActive ? Colors.deepOrange : Colors.grey,
                ),
                title: Text(streak.title),
                trailing: Text('${streak.days} days'),
              ),
            ),
          ),
        const SizedBox(height: 20),
        Text(
          'Achievement Badges',
          style: Theme.of(context).textTheme.titleMedium,
        ),
        const SizedBox(height: 8),
        if (badges.isEmpty)
          const Text('No badges unlocked yet.')
        else
          ...badges.map(
            (badge) => Card(
              margin: const EdgeInsets.only(bottom: 8),
              child: ListTile(
                leading: Icon(
                  badge.earned ? Icons.workspace_premium : Icons.lock_outline,
                ),
                title: Text(badge.name),
                subtitle: Text(badge.description),
              ),
            ),
          ),
      ],
    ));
  }
}

class _NomadPassportSkeleton extends StatelessWidget {
  const _NomadPassportSkeleton();

  @override
  Widget build(BuildContext context) {
    final baseColor = Colors.grey.shade300;
    return ListView(
      key: const Key('nomad_passport_loading_skeleton'),
      padding: const EdgeInsets.all(16),
      children: [
        _SkeletonBox(height: 20, width: 160, color: baseColor),
        const SizedBox(height: 12),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: List.generate(
            3,
            (_) => _SkeletonBox(height: 32, width: 100, color: baseColor),
          ),
        ),
        const SizedBox(height: 24),
        _SkeletonBox(height: 20, width: 140, color: baseColor),
        const SizedBox(height: 12),
        _SkeletonBox(height: 64, width: double.infinity, color: baseColor),
        const SizedBox(height: 12),
        _SkeletonBox(height: 64, width: double.infinity, color: baseColor),
      ],
    );
  }
}

class _SkeletonBox extends StatelessWidget {
  const _SkeletonBox({
    required this.height,
    required this.width,
    required this.color,
  });

  final double height;
  final double width;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      height: height,
      width: width,
      decoration: BoxDecoration(
        color: color,
        borderRadius: BorderRadius.circular(8),
      ),
    );
  }
}
