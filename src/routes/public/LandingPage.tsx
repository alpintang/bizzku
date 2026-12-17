import { useEffect, useRef, useState, type MouseEvent, type SyntheticEvent } from 'react';
import { Link } from 'react-router-dom';
import { Button as AstryxButton } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Wordmark } from '@/components/Brand';

const links = [
  { href: '#how-it-works', label: 'How it works' },
  { href: '#pricing', label: 'Pricing' },
  { href: '#questions', label: 'Questions' },
] as const;

/* Each note hangs under the tablet on a hand-drawn squiggle that points up at it. */
const cards = [
  {
    title: 'Customers scan after paying',
    body: 'Their order number has a status page, so nobody needs to ask the counter.',
  },
  {
    title: 'The kitchen works one list',
    body: 'New orders appear on the kitchen screen. No printed slip and no shouting.',
  },
  {
    title: 'Pro adds table ordering',
    body: 'Guests scan a QR code at the table, order and pay from their own phone.',
  },
] as const;

const features = [
  {
    title: 'The kitchen sees every ticket',
    body: 'Each order arrives in New. The kitchen taps Start, then Ready. The counter can see where every ticket stands.',
    points: [
      'New, Preparing and Ready columns',
      'Waiting time on every ticket',
      'One list for the whole kitchen',
    ],
    image: '/images/bizzku-tablet-2-kitchen.png',
    alt: 'The Bizzku kitchen screen with orders in New, Preparing and Ready columns.',
  },
  {
    title: 'The money is easy to read',
    body: 'Paid sales add up by day, month or year. A short list of numbers answers the question at the end of the day.',
    points: ['Paid sales and paid orders', 'Average order', 'Best day, month or year'],
    image: '/images/bizzku-tablet-3-sales.png',
    alt: 'The Bizzku sales screen with a bar chart of paid sales for the last two weeks.',
  },
  {
    title: 'Your menu, without the typing',
    body: 'Bizzku reads your printed menu from a photo. Free reads one photo a month. Pro reads five. You check each row, fix a price, then save.',
    points: [
      'One photo import a month on Free',
      'Five photo imports a month on Pro',
      'Check every row before it is saved',
    ],
    image: '/images/bizzku-tablet-4-menu.png',
    alt: 'The Bizzku menu screen listing burgers and sides with a photo import button.',
  },
] as const;

interface LandingPlan {
  name: string;
  price: string;
  note: string;
  pro: boolean;
  proIncludes?: string;
  features: string[];
}

const plans: LandingPlan[] = [
  {
    name: 'Free',
    price: 'RM 0',
    note: 'for every small kitchen',
    features: [
      'Cashier screen',
      'Live kitchen display',
      'Order status QR for customers',
      'Static DuitNow QR for payment',
      'Order logs and audit logs, and sales report',
      'AI menu import from a photo: 1 import a month',
      'Account profile, picture and two-step sign-in',
      'Up to 3 businesses on one account',
    ],
    pro: false,
  },
  {
    name: 'Pro',
    price: 'RM 39',
    note: 'a month, or RM 390 a year',
    proIncludes: 'Pro includes every Free feature, plus:',
    features: [
      'Unlimited businesses on one account',
      'Inventory: stock on menu items and separate stock items with units',
      'AI menu import from a photo: 5 imports a month',
      'QR ordering at the table',
      'Online card payments (FPX through Bayarcash with your own payment keys)',
      'Pre-order and pickup with pickup time slots',
      'Table reservations for customers',
      'Shift planner for staff',
      'Custom branding',
    ],
    pro: true,
  },
];

const questions = [
  {
    question: 'Why should my business switch to Bizzku?',
    answer:
      'Bizzku puts the cashier screen, the kitchen display, sales reports and stock in one simple POS system for small food businesses in Malaysia. Orders reach the kitchen the moment you send them, so staff shout less and serve faster. You can start on the Free plan and move to Pro when you need table ordering, inventory, staff shifts or online payments.',
  },
  {
    question: 'Can I try Bizzku for free?',
    answer:
      'Yes. The Free plan costs RM 0 and has no time limit. It includes the cashier screen, live kitchen display, order status QR for customers, a static DuitNow QR, order logs and audit logs, sales reports, one AI menu import a month and up to 3 businesses on one account. You pay only when you choose Pro.',
  },
  {
    question: 'What does the Pro plan offer?',
    answer:
      'Pro costs RM 39 a month or RM 390 a year and includes every Free feature, plus unlimited businesses on one account, inventory for menu items and stock items, 5 AI menu imports a month, QR ordering at the table, online card payments with FPX through Bayarcash using your own payment keys, pre-order and pickup with pickup time slots, table reservations for customers, a shift planner for staff and custom branding.',
  },
  {
    question: 'Do I need any hardware?',
    answer:
      'Not necessarily. Bizzku runs in a web browser on any tablet, laptop or phone, so you can start with a device you already own. Many shops use one tablet at the counter and a second screen in the kitchen, but one device can run both screens. Customers use their own phone to scan the order status QR or the table QR code.',
  },
  {
    question: 'How does QR ordering at the table work?',
    answer:
      'Each table gets its own QR code. Guests scan it with their phone, pick dishes from your menu, send the order to the kitchen and pay from the table. The order shows up on the kitchen display in the same way as a counter order. Table ordering is part of the Pro plan.',
  },
  {
    question: 'Can one account run more than one shop or branch?',
    answer:
      'Yes. One account can manage up to 3 businesses on the Free plan and unlimited businesses on Pro. Each business has its own menu, orders, stock, staff and reports, and you switch between them in one click.',
  },
  {
    question: 'Who is Bizzku for?',
    answer:
      'Bizzku is made for small food businesses in Malaysia, such as cafés, restaurants, food trucks, bakeries and stalls. If you take orders at a counter, send tickets to a kitchen and want to see your sales and stock in one place, Bizzku fits your daily work.',
  },
];

export default function LandingPage() {
  // The nav is fixed, so it needs a back wash once the hero is behind it.
  const [stuck, setStuck] = useState(false);
  const [openQuestion, setOpenQuestion] = useState<string | null>(null);

  useEffect(() => {
    const onScroll = () => setStuck(window.scrollY > 40);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const explore = () => {
    const target = document.getElementById('how-it-works');
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
  };

  // The screenshots are ours. They cannot be dragged out or saved from the menu.
  const keepImages = (event: SyntheticEvent) => event.preventDefault();

  // The tablet lifts only when the pointer is over the tablet itself, not over
  // the whole band. The box below is the tablet in the photo, in fractions.
  const stage = useRef<HTMLDivElement>(null);
  const tablet = useRef<HTMLImageElement>(null);
  const [overTablet, setOverTablet] = useState(false);

  const trackTablet = (event: MouseEvent) => {
    const box = stage.current?.getBoundingClientRect();
    const image = tablet.current;
    if (!box || !image) return;
    const [focusX = 0.5, focusY = 0.5] = getComputedStyle(image)
      .objectPosition.split(' ')
      .map((part) => Number.parseFloat(part) / 100);
    // The photo is 1448 x 1086 and fills the band like object-fit: cover does.
    const scale = Math.max(box.width / 1448, box.height / 1086);
    const width = 1448 * scale;
    const height = 1086 * scale;
    const left = box.left + (box.width - width) * focusX;
    const top = box.top + (box.height - height) * focusY;
    const x = (event.clientX - left) / width;
    const y = (event.clientY - top) / height;
    const inside = x > 0.19 && x < 0.57 && y > 0.24 && y < 0.59;
    setOverTablet((was) => (was === inside ? was : inside));
  };

  return (
    <div className="lp" onContextMenu={keepImages} onDragStart={keepImages}>
      <header className="lp-nav on-blue" data-stuck={stuck ? 'true' : 'false'}>
        <div className="lp-wrap lp-nav-inner">
          <Link to="/" className="lp-logo" aria-label="Bizzku home">
            <Wordmark tone="yellow" />
          </Link>
          <nav className="lp-nav-links" aria-label="Page sections">
            {links.map((link) => (
              <a key={link.href} href={link.href}>
                {link.label}
              </a>
            ))}
          </nav>
          <AstryxButton
            href="/app"
            label="Dashboard"
            variant="secondary"
            className="lp-btn lp-btn-cream"
          />
        </div>
      </header>

      <main>
        <section
          className="lp-hero on-blue"
          data-over-tablet={overTablet ? 'true' : 'false'}
          onMouseMove={trackTablet}
          onMouseLeave={() => setOverTablet(false)}
        >
          {/* The stall photo sits behind the blue wash. The tablet cutout sits
              on top of it and lines up with the tablet in the photo. */}
          <div className="lp-hero-stage" ref={stage}>
            <img
              className="lp-hero-photo"
              src="/images/hero.webp"
              alt=""
              width={1448}
              height={1086}
              fetchPriority="high"
              draggable={false}
            />
            <div className="lp-hero-wash" />
            <div className="lp-hero-float">
              <img
                ref={tablet}
                className="lp-hero-tablet"
                src="/images/hero-tablet-aligned.webp"
                alt="A tablet on a counter shows the Bizzku cashier: burger tiles, sides and an order for table 7."
                width={1448}
                height={1086}
                draggable={false}
              />
            </div>
          </div>
          <div className="lp-rings" aria-hidden="true" />
          <div className="lp-wrap lp-hero-inner">
            <div className="lp-hero-copy">
              <Heading level={1}>Sell more, stress less</Heading>
              <p className="lp-hero-lede">
                Bizzku is more than just a cashier system for your business.
              </p>
              <div className="lp-explore">
                <AstryxButton
                  href="/signup"
                  label="Start free"
                  variant="primary"
                  className="lp-btn lp-btn-sambal"
                />
                <AstryxButton
                  label="See how it works"
                  variant="secondary"
                  onClick={explore}
                  className="lp-btn lp-btn-ghost"
                />
              </div>
            </div>
          </div>
        </section>

        <section className="lp-frame-band">
          <div className="lp-wrap">
            <div className="lp-showcase">
              <div className="lp-frame">
                <img
                  src="/images/bizzku-tablet-1-cashier.png"
                  alt="The Bizzku cashier screen on a tablet, with dish tiles and an order at table 7."
                  width={2144}
                  height={1480}
                />
              </div>
              <div className="lp-cards">
                {cards.map((card) => (
                  <Card key={card.title} className="lp-card" padding={5}>
                    <Heading level={3}>{card.title}</Heading>
                    <Text as="p" color="secondary">
                      {card.body}
                    </Text>
                  </Card>
                ))}
              </div>
              {/* Hand-drawn lines from each note to the tablet. Whole px on a
                  1120 px row, so they meet the tablet edge at every wide size. */}
              <svg
                className="lp-scribbles"
                viewBox="0 0 1120 451"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path d="M218 104 C262 76 282 128 318 118 C340 112 344 134 358 150" />
                <path d="M218 344 C260 366 280 320 312 326 C336 330 344 318 355 310" />
                <path d="M902 232 C852 250 840 214 814 222 C796 228 782 224 765 226" />
              </svg>
            </div>
          </div>
        </section>

        <section className="lp-statement">
          <div className="lp-wrap">
            <p>
              Run the rush without shouting across the <em>kitchen</em>.
            </p>
          </div>
        </section>

        <section id="how-it-works" className="lp-wrap lp-features">
          {features.map((feature, index) => (
            <article
              key={feature.title}
              className={index === 1 ? 'lp-feature lp-feature-reverse' : 'lp-feature'}
            >
              <div className="lp-feature-shot">
                <img
                  src={feature.image}
                  alt={feature.alt}
                  width={2144}
                  height={1480}
                  loading="lazy"
                />
              </div>
              <div className="lp-feature-text">
                <Heading level={2}>{feature.title}</Heading>
                <Text as="p" color="secondary">
                  {feature.body}
                </Text>
                <ul>
                  {feature.points.map((point) => (
                    <li key={point}>{point}</li>
                  ))}
                </ul>
              </div>
            </article>
          ))}
        </section>

        <section id="pricing" className="lp-pricing">
          <div className="lp-wrap">
            <Heading level={2} className="lp-section-title">
              Two plans, one counter
            </Heading>
            <p className="lp-section-sub">
              Start free at the counter. Add Pro for inventory, shifts, tables and online payment.
            </p>
            <div className="lp-plans">
              {plans.map((plan) => (
                <Card
                  key={plan.name}
                  className={plan.pro ? 'lp-plan lp-plan-pro' : 'lp-plan'}
                  padding={0}
                >
                  {plan.pro ? <span className="lp-plan-badge">Most chosen</span> : null}
                  <Heading level={3} className="lp-plan-name">
                    {plan.name}
                  </Heading>
                  <p className="lp-plan-price">
                    {plan.price} <span>{plan.note}</span>
                  </p>
                  {plan.proIncludes ? <p className="lp-plan-lead">{plan.proIncludes}</p> : null}
                  <ul>
                    {plan.features.map((feature) => (
                      <li key={feature}>
                        <span className="lp-tick" aria-hidden="true">
                          ✓
                        </span>
                        {feature}
                      </li>
                    ))}
                  </ul>
                  <AstryxButton
                    href="/signup"
                    label={plan.pro ? 'Try now' : 'Start free'}
                    variant={plan.pro ? 'primary' : 'secondary'}
                    className={plan.pro ? 'lp-btn lp-btn-green' : 'lp-btn lp-btn-plus'}
                  />
                </Card>
              ))}
            </div>
          </div>
        </section>

        <section id="questions" className="lp-questions">
          <div className="lp-wrap">
            <Heading level={2} className="lp-section-title">
              Questions
            </Heading>
            <p className="lp-section-sub">Short answers to the things owners ask first.</p>
            <div className="lp-qa">
              {questions.map((item) => (
                <details
                  key={item.question}
                  open={openQuestion === item.question}
                  onToggle={(event) => {
                    const isOpen = event.currentTarget.open;
                    setOpenQuestion((current) => {
                      if (isOpen) return item.question;
                      return current === item.question ? null : current;
                    });
                  }}
                >
                  <summary>{item.question}</summary>
                  <p>{item.answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer on-blue">
        <div className="lp-wrap lp-footer-inner">
          <div className="lp-footer-brand">
            <Link to="/" aria-label="Bizzku home">
              <Wordmark tone="yellow" />
            </Link>
            <div className="lp-footer-partner">
              <img src="/brand/rekacode-wordmark-reversed.svg" alt="Rekacode" />
            </div>
          </div>
          <nav aria-label="Footer sections">
            {links.map((link) => (
              <a key={link.href} href={link.href}>
                {link.label}
              </a>
            ))}
          </nav>
          <small>
            <a href="mailto:hello@bizzku.my">hello@bizzku.my</a>
          </small>
        </div>
      </footer>
    </div>
  );
}
