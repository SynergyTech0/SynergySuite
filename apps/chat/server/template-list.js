const lists = (...titles) => titles.map(title => ({ title }));
const cards = (at, ...titles) => titles.map(title => ({ title, list: at }));

module.exports = [
  {
    id: 'client', icon: '🤝', name: 'Client project', about: 'Plan and deliver work for a client.',
    topic: 'Plan, progress and decisions for this client', private: true,
    canvas: `# {{channel}}

Started {{date}} by {{owner}}.

## Goal

What the client needs, in one or two sentences.

## People

| Who | Role | Contact |
| --- | --- | --- |
| {{owner}} | Project lead |  |
|  | Client contact |  |

## Key dates

- [ ] Kickoff
- [ ] First review
- [ ] Delivery

## Decisions

- 

## Links

Files and pages everyone needs.`,
    board: { lists: lists('To do', 'In progress', 'With the client', 'Done'), cards: cards(0, 'Confirm scope and price', 'Hold the kickoff call', 'Agree the delivery date') },
  },
  {
    id: 'incident', icon: '🚨', name: 'Incident', about: 'Work through an outage together and keep a record.',
    topic: 'One incident, from first report to review', private: false,
    canvas: `# {{channel}}

Opened {{date}} by {{owner}}.

## What is happening

Who is affected, and what they see.

## Roles

- Lead: {{owner}}
- Updates to customers: 
- Fixing it: 

## Timeline

- Opened

## Checklist

- [ ] Confirm what is broken
- [ ] Tell the people affected
- [ ] Fix it, or work around it
- [ ] Confirm it is working again
- [ ] Write the review

## Review

What happened, why, and what will stop it happening again.`,
    board: { lists: lists('To do', 'Doing', 'Done'), cards: cards(0, 'Find the cause', 'Tell the people affected', 'Write the review') },
    apps: [{ app: 'status' }],
  },
  {
    id: 'launch', icon: '🚀', name: 'Product launch', about: 'Get something new ready, out the door and noticed.',
    topic: 'Everything needed for launch day', private: false,
    canvas: `# {{channel}}

Owner: {{owner}}

## What we are launching

One sentence a customer would understand.

## Launch day

Date: 

- [ ] Product ready
- [ ] Price agreed
- [ ] Website updated
- [ ] Announcement written
- [ ] Support knows what to expect

## Messages

Who it is for, and why they will care.

## After launch

What we will measure, and when we will look.`,
    board: { lists: lists('Ideas', 'To do', 'In progress', 'Done'), cards: cards(1, 'Write the announcement', 'Update the website', 'Prepare support answers', 'Final check the day before') },
  },
  {
    id: 'team', icon: '👥', name: 'Team', about: 'A home for a team: priorities, meetings and how you work.',
    topic: 'Team updates and questions', private: false,
    canvas: `# {{channel}}

## This week

- [ ] 

## Team

| Who | Works on |
| --- | --- |
| {{owner}} |  |

## Meetings

When we meet, and what we cover.

## How we work

Where to ask, who decides, and when we are around.

## Useful links

Files and pages we use most.`,
    board: { lists: lists('To do', 'Doing', 'Done'), cards: [] },
  },
  {
    id: 'support', icon: '🎧', name: 'Customer support', about: 'Handle requests together, with Desk tickets in the channel.',
    topic: 'Questions and problems from customers', private: false,
    canvas: `# {{channel}}

## On duty

- {{owner}}

## Before you answer

- [ ] Is it already known?
- [ ] Is there a ticket in Desk?
- [ ] Does anyone else need to know?

## Common answers

Questions that keep coming up, and what to say.

## Who to ask

- Billing: 
- Technical: `,
    apps: [{ app: 'desk' }],
  },
];
