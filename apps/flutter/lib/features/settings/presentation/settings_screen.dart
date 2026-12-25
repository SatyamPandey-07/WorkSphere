import 'package:flutter/material.dart';
import 'package:worksphere_app/core/theme/theme_controller.dart';

class SettingsScreen extends StatelessWidget {
  const SettingsScreen({required this.themeController, super.key});

  final WorkSphereThemeController themeController;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Settings')),
      body: AnimatedBuilder(
        animation: themeController,
        builder: (context, _) => ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Text('Appearance', style: Theme.of(context).textTheme.titleLarge),
            const SizedBox(height: 8),
            Semantics(
              label: 'Application theme',
              child: SegmentedButton<WorkSphereTheme>(
                key: const Key('theme_selector'),
                style: const ButtonStyle(
                  minimumSize: WidgetStatePropertyAll(Size(48, 48)),
                  tapTargetSize: MaterialTapTargetSize.padded,
                  visualDensity: VisualDensity.standard,
                ),
                segments: const [
                  ButtonSegment(
                    value: WorkSphereTheme.light,
                    label: Text('Light', semanticsLabel: 'Light'),
                    icon: Icon(Icons.light_mode),
                  ),
                  ButtonSegment(
                    value: WorkSphereTheme.dark,
                    label: Text('Dark', semanticsLabel: 'Dark'),
                    icon: Icon(Icons.dark_mode),
                  ),
                  ButtonSegment(
                    value: WorkSphereTheme.highContrast,
                    label: Text(
                      'High contrast',
                      semanticsLabel: 'High contrast',
                    ),
                    icon: Icon(Icons.contrast),
                  ),
                ],
                selected: {themeController.theme},
                onSelectionChanged: (selection) {
                  themeController.select(selection.first);
                },
              ),
            ),
          ],
        ),
      ),
    );
  }
}
