import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';

interface WorkflowJob {
    name?: string;
    needs?: string | string[];
    steps?: Array<{
        name?: string;
        run?: string;
        uses?: string;
    }>;
}

interface GitHubWorkflow {
    jobs?: Record<string, WorkflowJob>;
}

describe('.github/workflows/release-flutter.yml (Pre-Build Analyze & Test Gate)', () => {
    const workflowPath = path.resolve(
        process.cwd(),
        '.github/workflows/release-flutter.yml'
    );

    let workflow: GitHubWorkflow;

    beforeAll(() => {
        const rawYaml = fs.readFileSync(workflowPath, 'utf8');
        workflow = yaml.load(rawYaml) as GitHubWorkflow;
    });

    test('defines a quality-gate job that executes flutter pub get, flutter analyze, and flutter test in order', () => {
        const jobs = workflow.jobs ?? {};
        const qualityGate = jobs['quality-gate'];

        expect(qualityGate).toBeDefined();
        expect(Array.isArray(qualityGate?.steps)).toBe(true);

        const runCommands = (qualityGate?.steps ?? [])
            .map((step) => step.run ?? '')
            .filter(Boolean);

        const pubGetIndex = runCommands.findIndex((cmd) =>
            cmd.includes('flutter pub get')
        );
        const analyzeIndex = runCommands.findIndex((cmd) =>
            cmd.includes('flutter analyze')
        );
        const testIndex = runCommands.findIndex((cmd) =>
            cmd.includes('flutter test')
        );

        expect(pubGetIndex).toBeGreaterThanOrEqual(0);
        expect(analyzeIndex).toBeGreaterThan(pubGetIndex);
        expect(testIndex).toBeGreaterThan(analyzeIndex);
    });

    test('blocks release binary packaging and publishing behind needs: quality-gate', () => {
        const jobs = workflow.jobs ?? {};

        const buildJob = jobs['build-android-release'];
        expect(buildJob).toBeDefined();
        const buildNeeds = Array.isArray(buildJob?.needs)
            ? buildJob.needs
            : [buildJob?.needs].filter(Boolean);
        expect(buildNeeds).toContain('quality-gate');

        const buildCommands = (buildJob?.steps ?? [])
            .map((step) => step.run ?? '')
            .join('\n');
        expect(buildCommands).toContain('flutter build apk --release');
        expect(buildCommands).toContain('flutter build appbundle --release');

        const publishJob = jobs['publish-release'];
        expect(publishJob).toBeDefined();
        const publishNeeds = Array.isArray(publishJob?.needs)
            ? publishJob.needs
            : [publishJob?.needs].filter(Boolean);
        expect(publishNeeds).toContain('quality-gate');
        expect(publishNeeds).toContain('build-android-release');
    });
});