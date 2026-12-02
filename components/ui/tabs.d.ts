/**
 * What `tabs.jsx` takes, for screens written in TypeScript.
 *
 * The kit's pieces are JavaScript, and TypeScript works out a JavaScript
 * piece's properties from the way it takes them apart, so it believes
 * `className` is required and a screen that leaves it out does not compile.
 * This file says what the pieces take that the screens use: a `div`'s (or, for
 * a tab, a `button`'s) own properties, and the few Base UI adds. It describes
 * the pieces and changes nothing in them; if a piece ever changes what it
 * takes, this file changes with it.
 */

import type { ComponentProps, JSX } from 'react';

type DivProps = Omit<ComponentProps<'div'>, 'defaultValue' | 'onChange'>;

export declare function Tabs(
  props: DivProps & {
    /** Base UI: the chosen tab, held by the screen (it then stays exactly as given, even while disabled). */
    readonly value?: string;
    /** Base UI: a tab was chosen; the screen sets `value` to it. */
    readonly onValueChange?: (value: string) => void;
  },
): JSX.Element;

export declare function TabsList(props: DivProps): JSX.Element;

export declare function TabsTrigger(
  props: Omit<ComponentProps<'button'>, 'value'> & {
    /** Base UI: which panel this tab shows. */
    readonly value: string;
  },
): JSX.Element;

export declare function TabsContent(
  props: DivProps & {
    /** Base UI: the tab that shows this panel. */
    readonly value: string;
    /** Base UI: keep the panel on the page, hidden, while another tab is chosen (a form keeps its draft). */
    readonly keepMounted?: boolean;
  },
): JSX.Element;
