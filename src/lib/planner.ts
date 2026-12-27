import type {Tab} from './places';
import type {Slip} from './desk';
/** What was worked out before a move. The writer can open it and put it right. */
export type Brief={topic:string;decided:string[];open:string[];cards:string[];scenes:string[]};
/** What the planner has to show at one tab. `moved` came from another tab, and `offer` asks before it goes. */
export type Trip={id:string;kind:'moved'|'offer'|'found'|'changes'|'more';said:string;why:string;to:string;from:string;brief:Brief|null;answer:string;sources:NonNullable<Slip['sources']>;slip:Slip|null;next:string};
export type PlanState={working:string;error:string;trip:Trip|null};
/** What came of a message. `here` leaves it to the tab it was typed in. */
export type Planned={do:'here';kind?:'chat'|'change'|'update'|'fresh';said?:string}|{do:'done'|'wait'|'offer'}|{do:'go';url:string;at:Tab|'bible';scene:string;said?:string};
