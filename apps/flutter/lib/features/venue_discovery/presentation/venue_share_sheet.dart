import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:share_plus/share_plus.dart';

const String _webBaseUrl = String.fromEnvironment(
  'WORKSPHERE_WEB_BASE_URL',
  defaultValue: 'https://work-sphere-one.vercel.app',
);

Future<void> showVenueShareSheet(
  BuildContext context, {
  required String venueId,
  required String venueName,
}) async {
  final shareUrl = Uri.parse(
    '$_webBaseUrl/venues/${Uri.encodeComponent(venueId)}',
  );

  await showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    builder: (sheetContext) {
      return SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Share Venue',
                style: Theme.of(sheetContext).textTheme.titleLarge,
              ),
              const SizedBox(height: 8),
              Text(venueName),
              const SizedBox(height: 20),
              const Text('Copy Shortlink'),
              const SizedBox(height: 8),
              SelectableText(shareUrl.toString()),
              const SizedBox(height: 16),
              SizedBox(
                width: double.infinity,
                child: OutlinedButton.icon(
                  onPressed: () async {
                    await Clipboard.setData(
                      ClipboardData(text: shareUrl.toString()),
                    );
                    if (!sheetContext.mounted) return;
                    Navigator.pop(sheetContext);
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(
                        content: Text('Copied to clipboard!'),
                      ),
                    );
                  },
                  icon: const Icon(Icons.copy),
                  label: const Text('Copy Shortlink'),
                ),
              ),
              const SizedBox(height: 8),
              SizedBox(
                width: double.infinity,
                child: FilledButton.icon(
                  onPressed: () async {
                    await SharePlus.instance.share(
                      ShareParams(
                        title: '$venueName | WorkSphere',
                        text: 'Check out $venueName on WorkSphere!',
                        uri: shareUrl,
                      ),
                    );
                  },
                  icon: const Icon(Icons.share),
                  label: const Text('Share Venue'),
                ),
              ),
            ],
          ),
        ),
      );
    },
  );
}
