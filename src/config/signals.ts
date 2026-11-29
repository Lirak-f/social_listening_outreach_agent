// The signal taxonomy: which life events we look for, how much each one matters, and the
// phrases and hashtags used to find them. Source: docs/SIGNAL_TAXONOMY.md.
//
// Adding a life event is one new entry in SIGNAL_TYPES. Weights are starting guesses:
// tune them with the eval set.
//
// English only for now (D26). Draft Albanian phrases are kept in docs/SIGNAL_TAXONOMY.md.

export interface SignalTypeConfig {
  id: string; // stored in signals.type
  label: string; // shown in the UI
  weight: number; // business weight, 0..1
  sensitive: boolean; // gentle draft, no product mention, "sensitive" badge
  excluded?: boolean; // never a lead (health)
  phrases: string[]; // English phrase bank for search queries
  hashtags: string[]; // for Mastodon hashtag timelines (without the #)
}

export const SIGNAL_TYPES = [
  {
    id: "new_baby",
    label: "New baby / pregnancy",
    weight: 1.0,
    sensitive: false,
    phrases: [
      "we're expecting",
      "36 weeks",
      "due date",
      "nursery is done",
      "first night home from the hospital",
      "baby is here",
      "gender reveal",
    ],
    hashtags: ["pregnant", "babyontheway", "newborn", "newmom", "newdad", "firsttimeparents"],
  },
  {
    id: "home_purchase",
    label: "Buying a home",
    weight: 0.9,
    sensitive: false,
    phrases: ["got the keys", "closing day", "we closed", "first home", "mortgage approved", "offer accepted"],
    hashtags: ["newhome", "firsthome", "homeowner", "closingday", "firsttimehomebuyer"],
  },
  {
    id: "loss_of_parent",
    label: "Losing a parent",
    weight: 0.8,
    sensitive: true,
    phrases: ["lost my dad", "my mom passed", "first holiday without", "funeral was today", "miss you dad"],
    hashtags: ["grief", "griefjourney", "lossofaparent"],
  },
  {
    id: "new_business",
    label: "Starting a business",
    weight: 0.8,
    sensitive: false,
    phrases: ["quit my job to", "launched my own", "opened the doors", "first client", "officially self-employed"],
    hashtags: ["smallbusiness", "newbusiness", "entrepreneur", "shoplocal"],
  },
  {
    id: "marriage",
    label: "Marriage / engagement",
    weight: 0.8,
    sensitive: false,
    phrases: ["she said yes", "we got married", "wedding planning", "just married"],
    hashtags: ["justmarried", "engaged", "wedding"],
  },
  {
    id: "caring_parents",
    label: "Caring for aging parents",
    weight: 0.6,
    sensitive: false,
    phrases: ["moving mom in with us", "caring for my dad", "parent's care home"],
    hashtags: ["caregiver"],
  },
  {
    id: "new_job",
    label: "New job / promotion",
    weight: 0.4,
    sensitive: false,
    phrases: ["first day at the new job", "got promoted", "accepted the offer"],
    hashtags: ["newjob"],
  },
  {
    id: "kids_school",
    label: "Kids starting school or college",
    weight: 0.4,
    sensitive: false,
    phrases: ["dropped her off at uni", "first day of school"],
    hashtags: ["firstdayofschool"],
  },
  {
    id: "divorce",
    label: "Divorce / separation",
    weight: 0.5,
    sensitive: true,
    phrases: ["finalizing the divorce", "co-parenting schedule"],
    hashtags: [],
  },
  {
    id: "direct_intent",
    label: "Asking about protection",
    weight: 1.0,
    sensitive: false,
    phrases: ["do I need life insurance", "what happens to my family if", "term vs whole life"],
    hashtags: ["lifeinsurance"],
  },
  {
    // Kept in the taxonomy so the LLM can name it, but it is never a lead (D4).
    id: "health",
    label: "Health diagnosis",
    weight: 0,
    sensitive: true,
    excluded: true,
    phrases: [],
    hashtags: [],
  },
] as const satisfies readonly SignalTypeConfig[];

export type SignalTypeId = (typeof SIGNAL_TYPES)[number]["id"];

export const SIGNAL_TYPE_IDS = SIGNAL_TYPES.map((t) => t.id) as [SignalTypeId, ...SignalTypeId[]];

const byId = new Map<string, SignalTypeConfig>(SIGNAL_TYPES.map((t) => [t.id, t]));

/** The config for one signal type, or undefined if the id is not in the taxonomy. */
export function getSignalType(id: string): SignalTypeConfig | undefined {
  return byId.get(id);
}

/** The label to show for a signal type. Falls back to the id for a type no longer in the taxonomy. */
export function signalLabel(id: string): string {
  return getSignalType(id)?.label ?? id;
}

/** Signal types that can make someone a lead (everything except excluded ones). */
export function leadSignalTypes(): SignalTypeConfig[] {
  return SIGNAL_TYPES.filter((t: SignalTypeConfig) => !t.excluded);
}
