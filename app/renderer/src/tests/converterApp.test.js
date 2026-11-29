import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import ConverterApp from '../ConverterApp.vue';

const MOCK_KNOWN_REPOS = [
  {
    id: 'lone-wolf-project-aon',
    name: 'Lone Wolf (Project Aon)',
    description: "Playable Ink ports of Joe Dever's Lone Wolf gamebooks from Project Aon.",
    author: 'fnf (port) / Joe Dever (original)',
    homepage: 'https://github.com/fnf/eenk-stories-lone-wolf',
    source: {
      type: 'github',
      repo: 'fnf/eenk-stories-lone-wolf',
      ref: 'main',
      manifestPath: 'eenk-converter.json'
    }
  }
];

const MOCK_MANIFEST_WITH_LICENSE = {
  schemaVersion: 1,
  id: 'lone-wolf-project-aon',
  name: 'Lone Wolf (Project Aon)',
  description: "Playable Ink ports of Joe Dever's Lone Wolf gamebooks from Project Aon.",
  homepage: 'https://github.com/fnf/eenk-stories-lone-wolf',
  notes: 'Rebuilding a book resets in-progress saves on device.',
  licenseNotice: {
    title: 'Project Aon License (2019-12-02)',
    summary: 'Personal use only.',
    url: 'https://www.projectaon.org/en/Main/License'
  },
  runtime: {
    type: 'pyodide',
    entrypoint: 'tools/build.py',
    args: ['--book', '{item.id}']
  },
  items: [
    {
      id: '01',
      title: 'Book 1: Flight from the Dark',
      lastUpdateTime: '2026-11-20T00:00:00Z',
      notes: 'Fixed combat bonus calculation in section 142.',
      outputInk: 'book01/build/full/book01_full.ink',
      outputName: 'lonewolf01'
    },
    {
      id: '02',
      title: 'Book 2: Fire on the Water',
      lastUpdateTime: '2026-11-29T12:00:00Z',
      notes: 'Updated Sommerswerd inventory check.',
      outputInk: 'book02/build/full/book02_full.ink',
      outputName: 'lonewolf02'
    }
  ]
};

const MOCK_MANIFEST_NO_LICENSE = {
  schemaVersion: 1,
  id: 'public-domain-tales',
  name: 'Public Domain Tales',
  notes: 'All included stories are in the public domain.',
  runtime: {
    type: 'pyodide',
    entrypoint: 'build.py',
    args: ['{item.id}']
  },
  items: [
    {
      id: 'story1',
      title: 'The Crystal Cave',
      outputInk: 'dist/story1.ink',
      outputName: 'crystal_cave'
    }
  ]
};

describe('Story Converter Wizard (ConverterApp.vue)', () => {
  let mockConverter;
  let mockInvoke;

  beforeEach(() => {
    setActivePinia(createPinia());
    if (!window.matchMedia) {
      window.matchMedia = vi.fn().mockImplementation(query => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }));
    }

    mockConverter = {
      getKnownRepos: vi.fn().mockResolvedValue({ repos: MOCK_KNOWN_REPOS, history: { version: 1, recipes: {} } }),
      checkUpdates: vi.fn().mockResolvedValue({}),
      loadManifest: vi.fn().mockResolvedValue({
        ok: true,
        manifest: MOCK_MANIFEST_WITH_LICENSE,
        source: { type: 'github', repo: 'fnf/eenk-stories-lone-wolf', ref: 'main', manifestPath: 'eenk-converter.json' },
        fromFallback: false,
        itemStatuses: {
          '01': { built: true, updateAvailable: false },
          '02': { built: true, updateAvailable: true }
        }
      }),
      selectFolder: vi.fn().mockResolvedValue('/tmp/my-books'),
      run: vi.fn(),
      cancel: vi.fn().mockResolvedValue({ ok: true }),
      revealPath: vi.fn(),
      onProgress: vi.fn().mockReturnValue(() => {})
    };
    mockInvoke = vi.fn().mockResolvedValue(undefined);

    window.api = {
      invoke: mockInvoke,
      receive: vi.fn(),
      openExternal: vi.fn(),
      converter: mockConverter
    };
  });

  it('starts on Source with known repos + GitHub input, displays notes & update badges, and completes .eenk flow', async () => {
    mockConverter.checkUpdates.mockResolvedValue({
      'lone-wolf-project-aon': { hasUpdates: true, updatedItemIds: ['02'] }
    });
    mockConverter.run.mockResolvedValue({
      ok: true,
      exportMode: 'eenk',
      destinationDir: '/tmp/my-books',
      results: [
        { id: '02', title: 'Book 2: Fire on the Water', mode: 'eenk', outputPath: '/tmp/my-books/lonewolf02.eenk', sizeBytes: 560000 }
      ]
    });

    const wrapper = mount(ConverterApp);
    await flushPromises();

    // Sidebar has 5 steps initially: Source -> License -> Books -> Output -> Convert
    const steps = wrapper.findAll('.flasher-sidebar .step-indicator');
    expect(steps.map(s => s.find('.step-label').text())).toEqual(['Source', 'License', 'Books', 'Output', 'Convert']);

    // Step 1: Source shows known repo with Update available badge and GitHub input
    expect(wrapper.find('.step-panel.active .step-heading').text()).toBe('Select Conversion Project');
    expect(wrapper.find('[data-repo-id="lone-wolf-project-aon"]').text()).toContain('Lone Wolf (Project Aon)');
    expect(wrapper.find('[data-repo-id="lone-wolf-project-aon"]').text()).toContain('Update available');
    expect(wrapper.find('#github-repo-input').exists()).toBe(true);

    // Next loads manifest for selected known repo
    await wrapper.find('.step-panel.active .btn-primary').trigger('click');
    await flushPromises();
    expect(mockConverter.loadManifest).toHaveBeenCalledWith({ type: 'known', id: 'lone-wolf-project-aon' });

    // Step 2: License
    expect(wrapper.find('.step-panel.active .step-heading').text()).toBe('Project Aon License (2019-12-02)');
    const licenseNext = wrapper.find('.step-panel.active .btn-primary');
    expect(licenseNext.attributes('disabled')).toBeDefined();
    await wrapper.find('#license-confirm').setValue(true);
    await licenseNext.trigger('click');

    // Step 3: Books shows converter notes, per-book notes, badges, and pre-selects updated book 02
    expect(wrapper.find('.step-panel.active .step-heading').text()).toContain('Select Books');
    expect(wrapper.find('.converter-notes').text()).toContain('Rebuilding a book resets in-progress saves on device.');
    expect(wrapper.find('[data-item-id="01"]').text()).toContain('Fixed combat bonus calculation in section 142.');
    expect(wrapper.find('[data-item-id="01"]').text()).toContain('Built');
    expect(wrapper.find('[data-item-id="01"]').text()).toContain('2026-11-20');
    expect(wrapper.find('[data-item-id="02"]').text()).toContain('Updated Sommerswerd inventory check.');
    expect(wrapper.find('[data-item-id="02"]').text()).toContain('Update available');
    expect(wrapper.find('[data-item-id="02"]').attributes('aria-pressed')).toBe('true');
    expect(wrapper.find('[data-item-id="01"]').attributes('aria-pressed')).toBe('false');

    await wrapper.find('.step-panel.active .btn-primary').trigger('click');

    // Step 4: Output
    expect(wrapper.find('.step-panel.active .step-heading').text()).toBe('Output');
    await wrapper.find('.version-row .btn-secondary').trigger('click');
    await flushPromises();

    await wrapper.find('.step-panel.active .btn-primary').trigger('click');
    await flushPromises();

    expect(mockConverter.run).toHaveBeenCalledWith(expect.objectContaining({
      recipeId: 'lone-wolf-project-aon',
      itemIds: ['02'],
      exportMode: 'eenk',
      destinationDir: '/tmp/my-books',
      source: expect.objectContaining({ type: 'github', repo: 'fnf/eenk-stories-lone-wolf', ref: 'main' })
    }));

    // Minimal Success Modal
    const modal = wrapper.find('.success-modal');
    expect(modal.exists()).toBe(true);
    expect(wrapper.text()).toContain('Saved 1 .eenk package to /tmp/my-books.');
    expect(wrapper.text()).toContain('Open Device Manager');

    await wrapper.find('.success-actions .btn-primary').trigger('click');
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith('eenk:open-device-management');
    expect(mockInvoke).toHaveBeenCalledWith('eenk:close-story-converter');
  });

  it('skips License step when manifest has no licenseNotice and supports custom GitHub input', async () => {
    mockConverter.loadManifest.mockResolvedValue({
      ok: true,
      manifest: MOCK_MANIFEST_NO_LICENSE,
      source: { type: 'github', repo: 'alice/public-domain-tales', ref: 'dev', manifestPath: 'eenk-converter.json' },
      fromFallback: false,
      itemStatuses: {}
    });

    const wrapper = mount(ConverterApp);
    await flushPromises();

    // Type custom GitHub repo into input
    const ghInput = wrapper.find('#github-repo-input');
    await ghInput.trigger('focus');
    await ghInput.setValue('alice/public-domain-tales@dev');

    await wrapper.find('.step-panel.active .btn-primary').trigger('click');
    await flushPromises();

    expect(mockConverter.loadManifest).toHaveBeenCalledWith({
      type: 'github',
      input: 'alice/public-domain-tales@dev'
    });

    // License step is omitted from sidebar and wizard lands directly on Books
    const steps = wrapper.findAll('.flasher-sidebar .step-indicator');
    expect(steps.map(s => s.find('.step-label').text())).toEqual(['Source', 'Books', 'Output', 'Convert']);
    expect(wrapper.find('.step-panel.active .step-heading').text()).toContain('Select Books');
    expect(wrapper.find('.converter-notes').text()).toContain('All included stories are in the public domain.');

    // Back from Books returns directly to Source
    await wrapper.find('.step-panel.active .btn-ghost').trigger('click');
    expect(wrapper.find('.step-panel.active .step-heading').text()).toBe('Select Conversion Project');
  });

  it('shows inline error on Source step when loading a custom GitHub manifest fails', async () => {
    mockConverter.loadManifest.mockResolvedValue({
      ok: false,
      error: 'Could not find eenk-converter.json in bob/empty-repo (checked: main, master).'
    });

    const wrapper = mount(ConverterApp);
    await flushPromises();

    await wrapper.find('#github-repo-input').setValue('bob/empty-repo');
    await wrapper.find('.step-panel.active .btn-primary').trigger('click');
    await flushPromises();

    expect(wrapper.find('.step-panel.active .step-heading').text()).toBe('Select Conversion Project');
    expect(wrapper.find('.config-error').text()).toContain('Could not find eenk-converter.json');
  });

  it('supports Ink Project export mode with Open Ink Project CTA', async () => {
    mockConverter.loadManifest.mockResolvedValue({
      ok: true,
      manifest: MOCK_MANIFEST_NO_LICENSE,
      source: { type: 'github', repo: 'alice/public-domain-tales', ref: 'main', manifestPath: 'eenk-converter.json' },
      fromFallback: false,
      itemStatuses: {}
    });
    mockConverter.run.mockResolvedValue({
      ok: true,
      exportMode: 'ink',
      destinationDir: '/tmp/my-books',
      results: [
        { id: 'story1', title: 'The Crystal Cave', mode: 'ink', outputPath: '/tmp/my-books/crystal_cave/crystal_cave.ink', projectDir: '/tmp/my-books/crystal_cave' }
      ]
    });

    const wrapper = mount(ConverterApp);
    await flushPromises();

    // Source -> Books (no license)
    await wrapper.find('.step-panel.active .btn-primary').trigger('click');
    await flushPromises();
    // Books -> Output
    await wrapper.find('.step-panel.active .btn-primary').trigger('click');

    await wrapper.find('[data-mode="ink"]').trigger('click');
    await wrapper.find('.version-row .btn-secondary').trigger('click');
    await flushPromises();

    await wrapper.find('.step-panel.active .btn-primary').trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Saved 1 Ink project to /tmp/my-books.');
    expect(wrapper.text()).toContain('Open Ink Project');

    await wrapper.find('.success-actions .btn-primary').trigger('click');
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith('eenk:open-project', '/tmp/my-books/crystal_cave/crystal_cave.ink');
    expect(mockInvoke).toHaveBeenCalledWith('eenk:close-story-converter');
  });

  it('exposes Local Folder + Manifest Config step in Advanced mode and passes recipeOverride', async () => {
    mockConverter.selectFolder
      .mockResolvedValueOnce('/tmp/lw-dev')
      .mockResolvedValueOnce('/tmp/my-books');
    mockConverter.loadManifest.mockResolvedValue({
      ok: true,
      manifest: MOCK_MANIFEST_WITH_LICENSE,
      source: { type: 'local', path: '/tmp/lw-dev', manifestPath: 'eenk-converter.json' },
      fromFallback: false,
      itemStatuses: {}
    });
    mockConverter.run.mockResolvedValue({
      ok: true,
      exportMode: 'eenk',
      destinationDir: '/tmp/my-books',
      results: [
        { id: '04', title: 'Book 4: The Chasm of Doom', mode: 'eenk', outputPath: '/tmp/my-books/lonewolf04.eenk' }
      ]
    });

    const wrapper = mount(ConverterApp);
    await flushPromises();

    // Enable Advanced mode on Source step -> reveals Local Converter Folder & adds Config step
    await wrapper.find('.advanced-toggle input').setValue(true);
    expect(wrapper.find('[data-action="browse-local"]').exists()).toBe(true);

    // Browse local folder and click Next -> loads local manifest and enters Config step
    await wrapper.find('[data-action="browse-local"]').trigger('click');
    await flushPromises();
    await wrapper.find('.step-panel.active .btn-primary').trigger('click');
    await flushPromises();

    expect(mockConverter.loadManifest).toHaveBeenCalledWith({ type: 'local', path: '/tmp/lw-dev' });
    expect(wrapper.find('.step-panel.active .step-heading').text()).toContain('Manifest Config');

    // Invalid JSON disables Next and shows error
    await wrapper.find('.config-editor').setValue('{ bad json');
    expect(wrapper.find('.config-error').exists()).toBe(true);
    expect(wrapper.find('.step-panel.active .btn-primary').attributes('disabled')).toBeDefined();

    // Valid custom JSON without source (inherits loaded local source) and without licenseNotice
    const custom = {
      schemaVersion: 1,
      id: 'lone-wolf-custom',
      name: 'Lone Wolf Dev',
      notes: 'Dev build notes',
      runtime: { type: 'pyodide', entrypoint: 'tools/build.py', args: ['--book', '{item.id}'] },
      items: [{ id: '04', title: 'Book 4: The Chasm of Doom', outputInk: 'book04/build/full/book04_full.ink', outputName: 'lonewolf04' }]
    };
    await wrapper.find('.config-editor').setValue(JSON.stringify(custom, null, 2));
    expect(wrapper.find('.config-error').exists()).toBe(false);

    // Config -> skips License (none in custom JSON) -> Books -> Output -> Convert
    await wrapper.find('.step-panel.active .btn-primary').trigger('click');
    expect(wrapper.find('.step-panel.active .step-heading').text()).toContain('Select Books');
    expect(wrapper.text()).toContain('Book 4: The Chasm of Doom');
    expect(wrapper.text()).toContain('Dev build notes');

    await wrapper.find('.step-panel.active .btn-primary').trigger('click');
    await wrapper.find('.step-panel.active .version-row .btn-secondary').trigger('click');
    await flushPromises();
    await wrapper.find('.step-panel.active .btn-primary').trigger('click');
    await flushPromises();

    expect(mockConverter.run).toHaveBeenCalledWith(expect.objectContaining({
      recipeId: 'lone-wolf-custom',
      itemIds: ['04'],
      source: expect.objectContaining({ type: 'local', path: '/tmp/lw-dev' }),
      recipeOverride: expect.objectContaining({
        id: 'lone-wolf-custom',
        notes: 'Dev build notes'
      })
    }));
  });
});
