import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import ConverterApp from '../ConverterApp.vue';

const MOCK_CATALOG = [
  {
    schemaVersion: 1,
    id: 'lone-wolf-project-aon',
    name: 'Lone Wolf (Project Aon)',
    description: 'Playable Ink ports of Joe Dever\'s Lone Wolf gamebooks from Project Aon.',
    homepage: 'https://github.com/fnf/eenk-stories-lone-wolf',
    licenseNotice: {
      title: 'Project Aon License (2019-12-02)',
      summary: 'Personal use only.',
      url: 'https://www.projectaon.org/en/Main/License'
    },
    items: [
      { id: '01', title: 'Book 1: Flight from the Dark', outputName: 'lonewolf01' },
      { id: '02', title: 'Book 2: Fire on the Water', outputName: 'lonewolf02' }
    ]
  }
];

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
      getCatalog: vi.fn().mockResolvedValue(MOCK_CATALOG),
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

  it('uses the 4-step flasher sidebar layout and shows minimal success modal for Direct .eenk flow', async () => {
    mockConverter.run.mockResolvedValue({
      ok: true,
      exportMode: 'eenk',
      destinationDir: '/tmp/my-books',
      results: [
        { id: '01', title: 'Book 1: Flight from the Dark', mode: 'eenk', outputPath: '/tmp/my-books/lonewolf01.eenk', sizeBytes: 560000 }
      ]
    });

    const wrapper = mount(ConverterApp);
    await flushPromises();

    // Sidebar has 4 steps
    const steps = wrapper.findAll('.flasher-sidebar .step-indicator');
    expect(steps.length).toBe(4);
    expect(steps.map(s => s.find('.step-label').text())).toEqual(['License', 'Books', 'Output', 'Convert']);

    // Step 1: License
    const step1Next = wrapper.find('.step-panel.active .btn-primary');
    expect(step1Next.attributes('disabled')).toBeDefined();

    await wrapper.find('#license-confirm').setValue(true);
    expect(step1Next.attributes('disabled')).toBeUndefined();
    await step1Next.trigger('click');

    // Step 2: Books
    expect(wrapper.find('.step-panel.active .step-heading').text()).toBe('Select Books');
    await wrapper.find('.step-panel.active .btn-primary').trigger('click');

    // Step 3: Output
    expect(wrapper.find('.step-panel.active .step-heading').text()).toBe('Output');
    expect(wrapper.text()).toContain('For direct transfer to device');
    expect(wrapper.text()).toContain('Editable Ink source files');
    expect(wrapper.text()).not.toContain('Recommended');

    await wrapper.find('.version-row .btn-secondary').trigger('click');
    await flushPromises();

    await wrapper.find('.step-panel.active .btn-primary').trigger('click');
    await flushPromises();

    expect(mockConverter.run).toHaveBeenCalledWith({
      recipeId: 'lone-wolf-project-aon',
      itemIds: ['01'],
      exportMode: 'eenk',
      destinationDir: '/tmp/my-books'
    });

    // Minimal Success Modal (no full-green flash-done class, no per-book list)
    const modal = wrapper.find('.success-modal');
    expect(modal.exists()).toBe(true);
    expect(modal.classes()).not.toContain('flash-done');
    expect(wrapper.text()).toContain('Saved 1 .eenk package to /tmp/my-books.');
    expect(wrapper.text()).toContain('Open Device Manager');

    await wrapper.find('.success-actions .btn-primary').trigger('click');
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith('eenk:open-device-management');
    expect(mockInvoke).toHaveBeenCalledWith('eenk:close-story-converter');
  });

  it('supports Ink Project export mode with Open Ink Project CTA', async () => {
    mockConverter.run.mockResolvedValue({
      ok: true,
      exportMode: 'ink',
      destinationDir: '/tmp/my-books',
      results: [
        { id: '01', title: 'Book 1: Flight from the Dark', mode: 'ink', outputPath: '/tmp/my-books/lonewolf01/lonewolf01.ink', projectDir: '/tmp/my-books/lonewolf01' }
      ]
    });

    const wrapper = mount(ConverterApp);
    await flushPromises();

    await wrapper.find('#license-confirm').setValue(true);
    await wrapper.find('.step-panel.active .btn-primary').trigger('click');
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
    expect(mockInvoke).toHaveBeenCalledWith('eenk:open-project', '/tmp/my-books/lonewolf01/lonewolf01.ink');
    expect(mockInvoke).toHaveBeenCalledWith('eenk:close-story-converter');
  });

  it('adds an editable Config step in Advanced mode and passes recipeOverride to converter:run', async () => {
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

    // Enable Advanced mode -> prepends Config step and focuses it
    await wrapper.find('.advanced-toggle input').setValue(true);
    const steps = wrapper.findAll('.flasher-sidebar .step-indicator');
    expect(steps.map(s => s.find('.step-label').text())).toEqual(['Config', 'License', 'Books', 'Output', 'Convert']);
    expect(wrapper.find('.step-panel.active .step-heading').text()).toBe('Catalog Config');

    // Invalid JSON disables Next and shows error
    await wrapper.find('.config-editor').setValue('{ bad json');
    expect(wrapper.find('.config-error').exists()).toBe(true);
    expect(wrapper.find('.step-panel.active .btn-primary').attributes('disabled')).toBeDefined();

    // Valid custom JSON with Book 4 and local source
    const custom = {
      schemaVersion: 1,
      id: 'lone-wolf-custom',
      name: 'Lone Wolf Dev',
      source: { type: 'local', path: '/tmp/lw-dev' },
      runtime: { type: 'pyodide', entrypoint: 'tools/build.py', args: ['--book', '{item.id}', '--skip-compile', '--skip-qa'] },
      licenseNotice: { title: 'Custom License', summary: 'Personal use only.' },
      items: [{ id: '04', title: 'Book 4: The Chasm of Doom', outputInk: 'book04/build/full/book04_full.ink', outputName: 'lonewolf04' }]
    };
    await wrapper.find('.config-editor').setValue(JSON.stringify(custom, null, 2));
    expect(wrapper.find('.config-error').exists()).toBe(false);

    // Config -> License -> Books -> Output -> Convert
    await wrapper.find('.step-panel.active .btn-primary').trigger('click');
    await wrapper.find('#license-confirm').setValue(true);
    await wrapper.find('.step-panel.active .btn-primary').trigger('click');
    expect(wrapper.text()).toContain('Book 4: The Chasm of Doom');
    await wrapper.find('.step-panel.active .btn-primary').trigger('click');
    await wrapper.find('.version-row .btn-secondary').trigger('click');
    await flushPromises();
    await wrapper.find('.step-panel.active .btn-primary').trigger('click');
    await flushPromises();

    expect(mockConverter.run).toHaveBeenCalledWith(expect.objectContaining({
      recipeId: 'lone-wolf-custom',
      itemIds: ['04'],
      recipeOverride: expect.objectContaining({
        id: 'lone-wolf-custom',
        source: { type: 'local', path: '/tmp/lw-dev' }
      })
    }));
  });
});
