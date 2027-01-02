import 'package:flutter/material.dart';

class VenueDetailData {
  const VenueDetailData({
    required this.id,
    required this.name,
    this.address,
    this.wifiMbps,
    this.wifiQuality,
    this.powerOutlets = const [],
    this.ambientNoiseDb,
    this.hasQuietZone = false,
    this.hasPhoneBooth = false,
    this.isPetFriendly = false,
    this.lighting,
    this.openingHours,
    this.photoUrls = const [],
  });

  final String id;
  final String name;
  final String? address;
  final double? wifiMbps;
  final String? wifiQuality;
  final List<String> powerOutlets;
  final double? ambientNoiseDb;
  final bool hasQuietZone;
  final bool hasPhoneBooth;
  final bool isPetFriendly;
  final String? lighting;
  final String? openingHours;
  final List<String> photoUrls;
}

class VenueDetailScreen extends StatefulWidget {
  const VenueDetailScreen({
    super.key,
    required this.venueId,
    this.loadVenue,
    this.initialVenue,
  });

  final String venueId;
  final Future<VenueDetailData?> Function(String venueId)? loadVenue;
  final VenueDetailData? initialVenue;

  @override
  State<VenueDetailScreen> createState() => _VenueDetailScreenState();
}

class _VenueDetailScreenState extends State<VenueDetailScreen> {
  Future<VenueDetailData?>? _future;

  @override
  void initState() {
    super.initState();
    _load();
  }

  void _load() {
    if (widget.loadVenue != null) {
      _future = widget.loadVenue!(widget.venueId);
    } else {
      _future = Future<VenueDetailData?>.value(widget.initialVenue);
    }
  }

  void _retry() {
    setState(() {
      _load();
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Venue Details')),
      body: FutureBuilder<VenueDetailData?>(
        future: _future,
        builder: (context, snapshot) {
          if (snapshot.connectionState == ConnectionState.waiting) {
            return const Center(child: CircularProgressIndicator());
          }
          if (snapshot.hasError) {
            return Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Icon(Icons.error_outline, size: 48),
                    const SizedBox(height: 12),
                    Text(
                      'Failed to load venue details.',
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    const SizedBox(height: 12),
                    ElevatedButton.icon(
                      onPressed: _retry,
                      icon: const Icon(Icons.refresh),
                      label: const Text('Retry'),
                    ),
                  ],
                ),
              ),
            );
          }

          final venue = snapshot.data;
          if (venue == null) {
            return Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Icon(Icons.location_off_outlined, size: 48),
                    const SizedBox(height: 12),
                    Text(
                      'No venue details available.',
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                  ],
                ),
              ),
            );
          }

          return ListView(
            padding: const EdgeInsets.all(16),
            children: [
              if (venue.photoUrls.isNotEmpty) ...[
                SizedBox(
                  height: 200,
                  child: ListView.separated(
                    scrollDirection: Axis.horizontal,
                    itemCount: venue.photoUrls.length,
                    separatorBuilder: (_, __) => const SizedBox(width: 8),
                    itemBuilder: (context, index) => ClipRRect(
                      borderRadius: BorderRadius.circular(12),
                      child: Image.network(
                        venue.photoUrls[index],
                        width: 300,
                        fit: BoxFit.cover,
                        errorBuilder: (_, __, ___) => Container(
                          width: 300,
                          color: Colors.grey.shade200,
                          child: const Icon(Icons.broken_image_outlined),
                        ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 16),
              ],
              Text(
                venue.name,
                style: Theme.of(context).textTheme.headlineSmall,
              ),
              if (venue.address != null && venue.address!.isNotEmpty) ...[
                const SizedBox(height: 4),
                Text(venue.address!),
              ],
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  if (venue.wifiMbps != null || venue.wifiQuality != null)
                    const Chip(
                      avatar: Icon(Icons.wifi, size: 18),
                      label: Text('WiFi'),
                    ),
                  if (venue.powerOutlets.isNotEmpty)
                    const Chip(
                      avatar: Icon(Icons.power, size: 18),
                      label: Text('Outlets'),
                    ),
                  if (venue.hasQuietZone)
                    const Chip(
                      avatar: Icon(Icons.volume_off, size: 18),
                      label: Text('Quiet Zone'),
                    ),
                  if (venue.isPetFriendly)
                    const Chip(
                      avatar: Icon(Icons.pets, size: 18),
                      label: Text('Pets'),
                    ),
                  if (venue.hasPhoneBooth)
                    const Chip(
                      avatar: Icon(Icons.phone_in_talk, size: 18),
                      label: Text('Phone Booth'),
                    ),
                ],
              ),
              const Divider(height: 28),
              _MetaTile(
                icon: Icons.wifi,
                title: 'WiFi',
                value: venue.wifiMbps != null
                    ? '${venue.wifiMbps!.toStringAsFixed(0)} Mbps'
                        '${venue.wifiQuality != null ? ' (${venue.wifiQuality})' : ''}'
                    : (venue.wifiQuality ?? 'Not reported'),
              ),
              _MetaTile(
                icon: Icons.power,
                title: 'Power Outlets',
                value: venue.powerOutlets.isNotEmpty
                    ? venue.powerOutlets.join(', ')
                    : 'Not reported',
              ),
              _MetaTile(
                icon: Icons.graphic_eq,
                title: 'Ambient Noise',
                value: venue.ambientNoiseDb != null
                    ? '${venue.ambientNoiseDb!.toStringAsFixed(0)} dB'
                    : 'Not reported',
              ),
              _MetaTile(
                icon: Icons.light_mode_outlined,
                title: 'Lighting',
                value: venue.lighting ?? 'Not reported',
              ),
              _MetaTile(
                icon: Icons.schedule,
                title: 'Opening Hours',
                value: venue.openingHours ?? 'Not reported',
              ),
            ],
          );
        },
      ),
    );
  }
}

class _MetaTile extends StatelessWidget {
  const _MetaTile({
    required this.icon,
    required this.title,
    required this.value,
  });

  final IconData icon;
  final String title;
  final String value;

  @override
  Widget build(BuildContext context) {
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: Icon(icon),
      title: Text(title),
      subtitle: Text(value),
    );
  }
}
