# Signal taxonomy

The readable version of `src/config/signals.ts`, which is the source of truth: change weights and phrases there and keep this table in step. Weights were tuned against the eval set (`npm run eval`). **The app is English only for now (D26): the Albanian column is not used and is kept for when Albanian support returns.** The Albanian phrases are a first draft and need review for natural phrasing and common variants (with and without ë/ç, Gheg and Tosk forms).

## Tiers

| Tier | Meaning | Example |
|---|---|---|
| 1 | Direct intent: asking about protection | "What happens to my kids if something happens to me?" |
| 2 | Event announced | "We just closed on our first house" |
| 3 | Event implied | "Finally got the keys today", "36 weeks and counting" |
| 4 | New financial responsibility | "Mortgage approved", "co-signed my brother's loan" |

## Event types

| id | Label | Weight | Sensitive | English phrases (implied + explicit) | Albanian phrases (draft) | Hashtags |
|---|---|---|---|---|---|---|
| `new_baby` | New baby / pregnancy | 1.0 | no | "we're expecting", "36 weeks", "due date", "nursery is done", "first night home from the hospital", "baby is here", "gender reveal" | "jam shtatzënë", "presim bebe", "lindi djali", "lindi vajza", "u bëmë prindër", "mirë se erdhe në jetë" | #pregnant #babyontheway #newborn #newmom #newdad #firsttimeparents |
| `home_purchase` | Buying a home | 0.9 | no | "got the keys", "closing day", "we closed", "first home", "mortgage approved", "offer accepted" | "blemë shtëpinë", "morëm çelësat", "banesa jonë e re", "kredi për banesë", "shtëpia jonë e parë" | #newhome #firsthome #homeowner #closingday #firsttimehomebuyer |
| `loss_of_parent` | Losing a parent | 0.8 | **yes** | "lost my dad", "my mom passed", "first holiday without", "funeral was today", "miss you dad" | "më ndërroi jetë babai", "u nda nga jeta nëna", "babai im i dashur", "Zoti e pushoftë" | #grief #griefjourney #lossofaparent |
| `new_business` | Starting a business | 0.8 | no | "quit my job to", "launched my own", "opened the doors", "first client", "officially self-employed" | "hapëm biznesin", "hapa biznesin tim", "biznes i ri", "inaugurimi", "lashë punën për" | #smallbusiness #newbusiness #entrepreneur #shoplocal |
| `marriage` | Marriage / engagement | 0.8 | no | "she said yes", "we got married", "wedding planning", "just married" | "u fejuam", "u martuam", "dasma jonë" | #justmarried #engaged #wedding |
| `caring_parents` | Caring for aging parents | 0.6 | no | "moving mom in with us", "caring for my dad", "parent's care home" | "kujdesem për prindërit", "nëna jeton me ne" | #caregiver |
| `new_job` | New job / promotion | 0.4 | no | "first day at the new job", "got promoted", "accepted the offer" | "puna e re", "dita e parë në punë" | #newjob |
| `kids_school` | Kids starting school or college | 0.4 | no | "dropped her off at uni", "first day of school" | "dita e parë e shkollës" | #firstdayofschool |
| `divorce` | Divorce / separation | 0.5 | **yes** | "finalizing the divorce", "co-parenting schedule" | "u ndamë", "divorci" | |
| `direct_intent` | Asking about protection | 1.0 | no | "do I need life insurance", "what happens to my family if", "term vs whole life" | "sigurim jete", "sigurimi i jetës", "a ia vlen sigurimi" | #lifeinsurance |
| `health` | Health diagnosis | 0 | yes | (any) | (any) | **excluded: never a lead** |

## Hard negatives for the eval set

- Games and fiction: "bought a house in Animal Crossing", "my Sims had a baby"
- Someone else's event: "my sister had a baby", "my neighbor bought a house" (subject: other)
- News and market talk: "housing prices are up again"
- Brands and ads: real estate agents, baby product shops, insurance companies
- Sarcasm and jokes: "my plant is my baby", "adopting a new cat, I'm a mom now"
- Song lyrics and quotes
- Condolences to someone else: "ngushëllime" / "sorry for your loss" (the author did not lose anyone)
