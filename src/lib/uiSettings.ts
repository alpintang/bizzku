import { supabase } from './supabase';

export type UiTheme = 'dapurly' | 'minimal' | 'liquid_glass';
export type CategoryLayout = 'list' | 'boxes';

export interface UiThemeOption {
  id: UiTheme;
  name: string;
  blurb: string;
  layout: CategoryLayout;
}

/** The three app themes. Each one picks a sensible category layout. */
export const UI_THEMES: UiThemeOption[] = [
  {
    id: 'dapurly',
    name: 'Bizzku',
    blurb: 'The default Bizzku look. Bizz Blue, Bizz Yellow and lively rounded buttons.',
    layout: 'list',
  },
  {
    id: 'minimal',
    name: 'Minimal',
    blurb: 'Square corners, flat surfaces and no button motion. Close to a plain POS.',
    layout: 'boxes',
  },
  {
    id: 'liquid_glass',
    name: 'Liquid Glass',
    blurb: 'Soft frosted glass panels, cool blue tones and gentle depth.',
    layout: 'boxes',
  },
];

export function themeOption(id: string | null | undefined): UiThemeOption {
  // Older rows saved the previous name before the theme was renamed.
  const wanted = id === 'warung' ? 'liquid_glass' : id;
  return UI_THEMES.find((theme) => theme.id === wanted) ?? UI_THEMES[0]!;
}

export async function saveUiSettings(
  businessId: string,
  uiTheme: UiTheme,
  categoryLayout: CategoryLayout,
): Promise<void> {
  const { error } = await supabase
    .from('businesses')
    .update({ ui_theme: uiTheme, category_layout: categoryLayout })
    .eq('id', businessId);
  if (error) throw new Error(error.message);
}
