import ObserverView from "../observer/ObserverView";

export default function Observer({ lite = false }: { lite?: boolean }) {
  return <ObserverView lite={lite} />;
}
