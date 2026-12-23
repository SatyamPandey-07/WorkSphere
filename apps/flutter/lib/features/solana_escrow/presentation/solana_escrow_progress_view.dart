import 'package:flutter/material.dart';
import 'package:worksphere_app/features/solana_escrow/data/solana_escrow_service.dart';
import 'package:worksphere_app/features/solana_escrow/domain/escrow_models.dart';

/// Renders live escrow confirmation progress and an optional Solana Explorer
/// action. The host supplies [onOpenExplorer] so navigation policy stays at
/// the application boundary.
class SolanaEscrowProgressView extends StatefulWidget {
  const SolanaEscrowProgressView({
    super.key,
    required this.service,
    required this.reference,
    required this.onOpenExplorer,
    this.bookingId,
    this.recipientWallet,
    this.signature,
    this.cluster = SolanaExplorerCluster.mainnetBeta,
  });

  final SolanaEscrowService service;
  final String reference;
  final String? signature;
  final SolanaExplorerCluster cluster;
  final ValueChanged<Uri> onOpenExplorer;
  final String? bookingId;
  final String? recipientWallet;

  @override
  State<SolanaEscrowProgressView> createState() =>
      _SolanaEscrowProgressViewState();
}

class _SolanaEscrowProgressViewState extends State<SolanaEscrowProgressView> {
  late Stream<EscrowTransactionStatus> _statusStream;
  bool _isReleasing = false;
  String? _releaseError;

  @override
  void initState() {
    super.initState();
    _statusStream = _createStatusStream();
  }

  @override
  void didUpdateWidget(covariant SolanaEscrowProgressView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.service != widget.service ||
        oldWidget.reference != widget.reference ||
        oldWidget.signature != widget.signature) {
      _statusStream = _createStatusStream();
    }
  }

  Stream<EscrowTransactionStatus> _createStatusStream() {
    return widget.service.pollTransactionStatus(
      reference: widget.reference,
      signature: widget.signature,
    );
  }

  SolanaExplorerLink? _explorerLink(String? signature) {
    final candidate = signature ?? widget.signature;
    if (candidate == null || !isValidBase58Signature(candidate)) return null;
    return widget.service.explorerLinkForSignature(
      signature: candidate,
      cluster: widget.cluster,
    );
  }

  Future<void> _releaseEscrow() async {
    final bookingId = widget.bookingId?.trim();
    if (bookingId == null || bookingId.isEmpty || _isReleasing) return;

    setState(() {
      _isReleasing = true;
      _releaseError = null;
    });
    try {
      await widget.service.releaseEscrow(
        bookingId: bookingId,
        recipientWallet: widget.recipientWallet,
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context)
        ..clearSnackBars()
        ..showSnackBar(
          const SnackBar(content: Text('Escrow released successfully')),
        );
    } catch (error) {
      if (!mounted) return;
      setState(() => _releaseError = error.toString());
    } finally {
      if (mounted) setState(() => _isReleasing = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: StreamBuilder<EscrowTransactionStatus>(
          stream: _statusStream,
          builder: (context, snapshot) {
            final status = snapshot.data;
            final progress = status?.progress ?? 0.0;
            final label = snapshot.hasError
                ? 'Unable to verify transaction'
                : switch (status?.status) {
                    EscrowTransactionPollStatus.pending =>
                      'Waiting for confirmation',
                    EscrowTransactionPollStatus.confirmed =>
                      'Transaction confirmed',
                    EscrowTransactionPollStatus.expired =>
                      'Confirmation timed out',
                    null => 'Checking transaction status…',
                  };
            final link = _explorerLink(status?.signature);

            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label, style: Theme.of(context).textTheme.titleMedium),
                const SizedBox(height: 12),
                Semantics(
                  label: 'Escrow confirmation progress',
                  value: '${(progress * 100).round()} percent',
                  child: LinearProgressIndicator(value: progress),
                ),
                if (status?.message?.isNotEmpty == true) ...[
                  const SizedBox(height: 8),
                  Text(status!.message!),
                ],
                if (link != null) ...[
                  const SizedBox(height: 8),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: TextButton.icon(
                      key: const Key('solana_escrow_explorer_link'),
                      onPressed: () => widget.onOpenExplorer(link.uri),
                      icon: const Icon(Icons.open_in_new),
                      label: const Text('View on Solana Explorer'),
                    ),
                  ),
                ],
                if (widget.bookingId?.trim().isNotEmpty == true &&
                    status?.isConfirmed == true) ...[
                  const SizedBox(height: 8),
                  FilledButton.icon(
                    key: const Key('solana_escrow_release'),
                    onPressed: _isReleasing ? null : _releaseEscrow,
                    icon: _isReleasing
                        ? const SizedBox.square(
                            dimension: 18,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.lock_open),
                    label: Text(
                      _isReleasing ? 'Verifying identity…' : 'Release escrow',
                    ),
                  ),
                  if (_releaseError != null) ...[
                    const SizedBox(height: 8),
                    Text(
                      _releaseError!,
                      key: const Key('solana_escrow_release_error'),
                      style: TextStyle(
                        color: Theme.of(context).colorScheme.error,
                      ),
                    ),
                  ],
                ],
                if (snapshot.hasError) ...[
                  const SizedBox(height: 8),
                  Text(
                    snapshot.error.toString(),
                    style: TextStyle(color: Theme.of(context).colorScheme.error),
                  ),
                ],
              ],
            );
          },
        ),
      ),
    );
  }
}
