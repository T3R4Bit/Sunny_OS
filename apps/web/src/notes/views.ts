/** What the Workspace tab holds besides pages. Each keeps an address and a shortcut of its own. */
export const HOME = { path: "/workspace", title: "Home" };

export const VIEWS = [
  { path: "/calendar", title: "Calendar" },
  { path: "/todos", title: "To-dos" },
  { path: "/shopping", title: "Shopping" },
  { path: "/projects", title: "Projects" },
] as const;

export type ViewPath = (typeof VIEWS)[number]["path"];

/** The view an address belongs to, or nothing for pages and for the rest of the app. */
export const viewOf = (address: string) =>
  VIEWS.find((v) => address === v.path || address.startsWith(`${v.path}/`));
