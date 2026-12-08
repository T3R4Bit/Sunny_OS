/** The ? dialog: every keyboard shortcut, the "go to" chords for the pages this device can open. */
import { Button, Dialog, Keys } from "@sunny-os/ui";
import { goKeys, SHORTCUTS } from "../lib/hotkeys";

export default function Shortcuts({
  pages,
  onClose,
}: {
  pages: { path: string; title: string }[];
  onClose: () => void;
}) {
  const groups = [
    ...SHORTCUTS.slice(0, 1),
    {
      group: "Go to",
      items: pages.flatMap((page) => {
        const keys = goKeys(page.path);
        return keys ? [{ keys, label: page.title }] : [];
      }),
    },
    ...SHORTCUTS.slice(1),
  ];
  return (
    <Dialog title="Keyboard shortcuts" onClose={onClose} className="shortcuts">
      <div className="shortcut-groups">
        {groups.map(({ group, items }) => (
          <section key={group} aria-label={group}>
            <h3 className="label">{group}</h3>
            <dl>
              {items.map((item) => (
                <div key={item.label} className="shortcut">
                  <dt>{item.label}</dt>
                  <dd>
                    <Keys keys={item.keys} label={item.keys.join(" ")} />
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <p className="caption">
        Go-to shortcuts are two keys: press G, then the letter. Shortcuts pause while you type in a
        field.
      </p>
      <div className="actions">
        <Button onClick={onClose}>Close</Button>
      </div>
    </Dialog>
  );
}
