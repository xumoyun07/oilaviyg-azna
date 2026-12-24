import type { Words } from './types';

export const en: Words = {
  title: 'Gʻazna: your family’s money in one place',
  about: 'Your family’s money in one place. Everyone writes down income and spending, the book is shared. Free.',
  nav: {
    menu: 'Menu', language: 'Language', skip: 'Skip to content',
    app: 'Features', roles: 'Who sees what', start: 'How to start', questions: 'Questions', signIn: 'Sign in',
  },
  open: 'Open the app',
  more: 'More about the app',
  story: [
    { title: 'Gʻazna', line: 'Your family’s money in one place.' },
    { title: 'Only for your family', line: 'You decide who sees what.' },
    { title: 'Every soʻm is seen', line: 'Everyone writes down income and spending, the book is shared.' },
    { title: 'You reach the goal together', line: 'Budgets, debts and savings in one plan.' },
    { title: 'Works without internet too', line: 'An entry stays on the phone and reaches the family when the connection is back. You need internet to sign in the first time.' },
    { title: 'Free for your home', line: 'Open the app' },
  ],
  help: 'Help the project',
  copied: 'Link copied, send it to your family',
  petal: '{spent} of {of} soʻm',
  petals: [
    'Groceries & Bazaar', 'Utilities', 'Transport & Fuel', 'Education & Courses', 'Health & Pharmacy',
    'Housing & Rent', 'Clothing', 'Family & Kids', 'Goal: a new fridge',
  ],
  entries: [
    { who: 'Grandma', what: 'Pharmacy' }, { who: 'Jasur', what: 'Salary' }, { who: 'Nodira', what: 'Power and gas' },
    { who: 'Jasur', what: 'Petrol' }, { who: 'Nodira', what: 'English class' }, { who: 'Nodira', what: 'Bazaar' },
  ],
  app: {
    title: 'What is in the app',
    parts: [
      {
        title: 'All entries in one list',
        text: 'Type the sum, choose a category, save. The shared list shows who spent the money, when and on what.',
        alt: 'The list of entries in the app: each one has a category, a sum and the name of the person who made it',
      },
      {
        title: 'Budgets, debts and goals',
        text: 'Set a monthly limit for a category and see how much is left. Debts and instalments, recurring bills and savings goals are in the same section.',
        alt: 'Budgets in the app: money spent in each category and its monthly limit',
      },
      {
        title: 'Where the money went',
        text: 'Analytics splits spending by category, day and family member and compares it with last month. You can download the report as Excel or PDF.',
        alt: 'Analytics in the app: spending of the month by category',
      },
    ],
    facts: [
      { name: 'Currency', text: 'Soʻm, dollar, rouble and euro. The rate comes from the Central Bank, or you type your own.' },
      { name: 'App language', text: 'Uzbek (Latin), Russian and English. Each family member picks their own.' },
      { name: 'Device', text: 'Phone, tablet and computer. A browser is enough.' },
      { name: 'Price', text: 'Free. No subscription and no ads.' },
    ],
  },
  roles: {
    title: 'Who sees what',
    text: 'The owner or an admin sets the rights of each member and can change them at any time.',
    list: [
      { name: 'Owner', text: 'The person who created the family. Sees and manages everything, can hand ownership to another member.' },
      { name: 'Admin', text: 'Sees everything, invites members, looks after budgets, debts and goals.' },
      { name: 'Member, whole family', text: 'Sees all entries of the family, adds and corrects their own.' },
      { name: 'Member, own records only', text: 'Sees only their own entries. Budgets, debts and goals stay closed.' },
    ],
  },
  start: {
    title: 'How to start',
    steps: [
      { title: 'Create a family', text: 'You need a family name, your own name, a login and a password. Keep the recovery codes the app gives you: they let you change a forgotten password.' },
      { title: 'Invite your relatives', text: 'Create an invite link in the «Family» section and send it in Telegram. The link works once and lasts 7 days.' },
      { title: 'Make the first entry', text: 'Tap the plus at the bottom of the screen, type the sum and choose a category. The whole family sees the entry.' },
    ],
    create: 'Create a family',
    have: 'Already have a family? Sign in',
    install: 'Install on a phone',
    installText: 'Sign in to the app and tap «Install» on the main page. An icon appears on the screen of the phone, and the app opens without internet.',
    ways: [
      { name: 'iPhone', text: 'In Safari tap the Share icon and choose «Add to Home Screen».' },
      { name: 'Android', text: 'Open the Chrome menu (⋮) and choose «Install app».' },
      { name: 'Computer', text: 'Open the app in Chrome or Edge and click «Install».' },
    ],
  },
  questions: {
    title: 'Questions',
    list: [
      { q: 'Is it really free?', a: 'Yes. There is no subscription, no paid section and no ads.' },
      { q: 'Do I have to connect a bank card?', a: 'No. The app never asks for a card number and does not connect to a bank. You write down income and spending yourself.' },
      { q: 'What happens without internet?', a: 'The entry stays on the phone and goes to the family when the connection is back. The first sign-in, inviting members and resetting a PIN need internet.' },
      { q: 'Can strangers see our entries?', a: 'Other families cannot. To sign in you need a login and password, or the family code, a name and a PIN. The data is kept on your phone and on a Cloudflare server.' },
      { q: 'What if a password or PIN is forgotten?', a: 'The owner changes the password with a recovery code. A member gets a PIN reset link from the owner or an admin.' },
      { q: 'Is it in the App Store or Google Play?', a: 'No. Gʻazna opens in the browser and is installed on the phone from this site.' },
      { q: 'Can we delete the family and its entries?', a: 'Yes, the owner does it. The family can be restored within 30 days, after that the data is removed from the server.' },
    ],
  },
  foot: { line: 'A free app for family money.', share: 'Send to your family' },
};
