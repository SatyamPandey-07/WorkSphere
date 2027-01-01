import 'package:flutter/material.dart';

class VenueDiscoveryLoading extends StatefulWidget {
  const VenueDiscoveryLoading({super.key});

  @override
  State<VenueDiscoveryLoading> createState() => _VenueDiscoveryLoadingState();
}

class _VenueDiscoveryLoadingState extends State<VenueDiscoveryLoading>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1300),
    );
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context)) {
      _controller.stop();
      _controller.value = 0;
    } else if (!_controller.isAnimating) {
      _controller.repeat();
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final base = colors.onSurface.withValues(alpha: 0.12);
    final highlight = colors.onSurface.withValues(alpha: 0.05);

    return Semantics(
      label: 'Loading venues',
      liveRegion: true,
      child: ExcludeSemantics(
        child: ListView.separated(
          physics: const NeverScrollableScrollPhysics(),
          padding: const EdgeInsets.all(16),
          itemCount: 5,
          separatorBuilder: (_, __) => const SizedBox(height: 12),
          itemBuilder: (context, index) => Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: AnimatedBuilder(
                animation: _controller,
                child: const _CardPlaceholder(),
                builder: (context, child) {
                  final position = -3.0 + 6.0 * _controller.value;
                  return ShaderMask(
                    blendMode: BlendMode.srcIn,
                    shaderCallback: (bounds) => LinearGradient(
                      begin: Alignment(position, 0),
                      end: Alignment(position + 2, 0),
                      colors: [base, highlight, base],
                    ).createShader(bounds),
                    child: child,
                  );
                },
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _CardPlaceholder extends StatelessWidget {
  const _CardPlaceholder();

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Row(
          children: [
            Expanded(child: _PlaceholderBar(widthFactor: 0.65, height: 20)),
            SizedBox(width: 12),
            _PlaceholderBar(width: 64, height: 24),
          ],
        ),
        const SizedBox(height: 8),
        const _PlaceholderBar(widthFactor: 0.7, height: 14),
        const SizedBox(height: 16),
        const Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            _PlaceholderBar(width: 88, height: 30),
            _PlaceholderBar(width: 100, height: 30),
          ],
        ),
      ],
    );
  }
}

class _PlaceholderBar extends StatelessWidget {
  const _PlaceholderBar({this.width, this.widthFactor, required this.height});

  final double? width;
  final double? widthFactor;
  final double height;

  @override
  Widget build(BuildContext context) {
    final bar = Container(
      width: width,
      height: height,
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(8),
      ),
    );
    if (widthFactor == null) return bar;
    return FractionallySizedBox(
      alignment: Alignment.centerLeft,
      widthFactor: widthFactor,
      child: bar,
    );
  }
}
