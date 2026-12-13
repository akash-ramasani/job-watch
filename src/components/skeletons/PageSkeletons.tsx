import type { ReactNode } from "react";
// (From the kit's own files, not "../kit": this file is part of every page, and the kit as a whole brings the dropdown
// and the entrance animation with it, and with them Headless UI and Framer Motion, about 80 KB compressed.)
import { CardSkeleton, FieldSkeleton, GroupSkeleton, PageHeaderSkeleton, RowSkeleton, Skeleton, YesNoSkeleton } from "../kit/Skeleton";
import { cardSurfaceCls, cn } from "../kit/tokens";

// Each page's loading skeleton, laid out as the page is (its cards, fields and rows, in its order and widths), so
// the page keeps its shape while its data arrives.

/** Profile, card for card as the page (measured against it, 2026-12-08): personal information, work authorization,
 *  application defaults, education, self-identification, your answers, resume, notifications, AI features, job types,
 *  companies to skip, user ID, sign-in methods, login history. */
export function ProfileSkeleton() {
  const pill = "h-10 w-32 rounded-full";
  return (
    <div className="page-wrapper" role="status" aria-label="Loading your profile">
      <PageHeaderSkeleton />
      <div className="space-y-6">
        {/* Personal information */}
        <CardSkeleton title="w-52">
          <FieldSkeleton span="sm:col-span-2" label="w-20" />
          <FieldSkeleton span="sm:col-span-2" label="w-36" />
          <FieldSkeleton span="sm:col-span-2" label="w-20" />
          <FieldSkeleton label="w-28" />
          <FieldSkeleton label="w-28" />
          <FieldSkeleton label="w-32" />
          <FieldSkeleton label="w-32" />
          <FieldSkeleton span="sm:col-span-2" label="w-10" />
          <FieldSkeleton span="sm:col-span-2" label="w-28" />
          <FieldSkeleton span="sm:col-span-2" label="w-24" />
          <FieldSkeleton span="sm:col-span-2" label="w-16" />
        </CardSkeleton>
        {/* Work authorization and visa */}
        <CardSkeleton title="w-64">
          <FieldSkeleton label="w-24" />
          <FieldSkeleton label="w-36" />
          <FieldSkeleton label="w-40" />
          <FieldSkeleton label="w-36" />
          <YesNoSkeleton rows={2} />
        </CardSkeleton>
        {/* Application defaults */}
        <CardSkeleton title="w-48">
          <FieldSkeleton span="sm:col-span-2" label="w-24" />
          <FieldSkeleton span="sm:col-span-2" label="w-24" />
          <FieldSkeleton span="sm:col-span-2" label="w-36" />
          <FieldSkeleton label="w-40" />
          <FieldSkeleton label="w-24" />
          <FieldSkeleton label="w-32" />
          <FieldSkeleton label="w-40" />
          <div className="col-span-full">
            <div className="flex h-6 items-center"><Skeleton className="h-4 w-36" /></div>
            <div className="mt-2 flex max-w-[372px] gap-2"><Skeleton className="h-[38px] flex-1" /><Skeleton className="h-[38px] w-[120px] rounded-full" /></div>
          </div>
          <FieldSkeleton span="sm:col-span-6" label="w-44" hint="w-24" />
          <GroupSkeleton />
          <YesNoSkeleton rows={4} />
        </CardSkeleton>
        {/* Education */}
        {/* Schools (one school: its rail, heading lines and six boxes, then Add school), test scores, certifications,
            high school results: the groups of components/EducationCard.tsx. */}
        <CardSkeleton title="w-28">
          <GroupSkeleton first action="h-5 w-20" />
          <div className="col-span-full border-l-2 border-gray-900/15 pl-4 sm:pl-6">
            <div className="flex h-6 items-center"><Skeleton className="h-3 w-40" /></div>
            <div className="mt-2 flex h-6 items-center"><Skeleton className="h-3.5 w-52" /></div>
            <div className="flex h-5 items-center"><Skeleton className="h-3 w-80 max-w-full" /></div>
            <div className="mt-5 grid grid-cols-1 gap-x-6 gap-y-6 sm:grid-cols-6">
              <FieldSkeleton label="w-14" />
              <FieldSkeleton label="w-16" />
              <FieldSkeleton label="w-24" />
              <FieldSkeleton span="sm:col-span-1" label="w-10" />
              <FieldSkeleton span="sm:col-span-1" label="w-8" />
              <FieldSkeleton span="sm:col-span-1" label="w-10" />
            </div>
          </div>
          <div className="col-span-full -mt-2"><Skeleton className="h-8 w-44 rounded-full" /></div>
          <GroupSkeleton />
          <FieldSkeleton label="w-20" />
          <FieldSkeleton label="w-20" />
          <GroupSkeleton />
          <div className="col-span-full -mt-2"><Skeleton className="h-[95px] w-full" /></div>
          <GroupSkeleton />
          <FieldSkeleton label="w-24" />
          <FieldSkeleton label="w-28" />
          <FieldSkeleton span="sm:col-span-6" label="w-44" box="h-[95px]" hint="w-48" />
        </CardSkeleton>
        {/* Voluntary self-identification */}
        <CardSkeleton title="w-64">
          <FieldSkeleton label="w-28" />
          <FieldSkeleton label="w-20" />
          <FieldSkeleton label="w-28" />
          <FieldSkeleton label="w-24" />
          <FieldSkeleton label="w-28" />
        </CardSkeleton>
        {/* Your answers for applications */}
        <CardSkeleton title="w-64" action="h-5 w-28" descriptionLines={2}>
          {[0, 1, 2, 3, 4, 5, 6].map((i) => <FieldSkeleton key={i} span="sm:col-span-4" label={i % 2 ? "w-36" : "w-28"} box="h-[68px]" hint="w-72" hintLines={[0, 3, 4].includes(i) ? 2 : 1} />)}
        </CardSkeleton>
        {/* Your resume */}
        <CardSkeleton title="w-32" footer={false}>
          <div className="col-span-full">
            <Skeleton className="h-[186px] w-full" />
            <div className="mt-4 flex h-5 items-center justify-center"><Skeleton className="h-3.5 w-40" /></div>
          </div>
        </CardSkeleton>
        {/* Notifications, AI features, job types: a title, a line and what sits on their right */}
        <CardSkeleton title="w-32" footer={false} action={pill} />
        <CardSkeleton title="w-28" footer={false} action={pill} />
        <CardSkeleton title="w-40" footer={false} action="h-5 w-8" />
        {/* Companies to skip */}
        <CardSkeleton title="w-40" footer={false}>
          <div className="col-span-full flex max-w-2xl gap-2"><Skeleton className="h-[38px] flex-1" /><Skeleton className="h-[38px] w-[75px] rounded-full" /></div>
        </CardSkeleton>
        {/* User ID */}
        <CardSkeleton title="w-20" footer={false}>
          <div className="col-span-full flex max-w-2xl gap-2"><Skeleton className="h-[38px] flex-1" /><Skeleton className="h-[38px] w-[108px] rounded-full" /></div>
        </CardSkeleton>
        {/* Sign-in methods */}
        <CardSkeleton title="w-36" footer={false}>
          <div className="col-span-full max-w-2xl">
            <div className="flex h-6 items-center"><Skeleton className="h-4 w-28" /></div>
            <div className="mt-0.5 flex h-5 items-center"><Skeleton className="h-3.5 w-44" /></div>
            <div className="mt-6 border-t border-gray-900/10 pt-6">
              <div className="flex h-6 items-center"><Skeleton className="h-4 w-28" /></div>
              <div className="mt-0.5 flex h-5 items-center"><Skeleton className="h-3.5 w-72" /></div>
              <div className="flex h-5 items-center"><Skeleton className="h-3.5 w-40" /></div>
              <div className="mt-[18px] flex gap-2"><Skeleton className="h-[38px] w-[319px]" /><Skeleton className="h-[38px] w-[110px] rounded-full" /></div>
            </div>
          </div>
        </CardSkeleton>
        {/* Login history */}
        <CardSkeleton title="w-32" footer={false} action="h-5 w-24">
          <div className="col-span-full -my-4 divide-y divide-gray-900/10">
            {[0, 1, 2].map((i) => <RowSkeleton key={i} tile="size-10" right={1} className="py-4" />)}
          </div>
        </CardSkeleton>
      </div>
    </div>
  );
}

/** Users: the invite codes card and the registered users card, as Users draws them (a 20px-padded header strip
 *  with its count, then 16px-padded rows: a 44px tile or 48px avatar, two lines, and what sits on the right). */
function UsersCardSkeleton({ rows, tile, right }: { rows: number; tile: string; right: ReactNode }) {
  return (
    <section aria-hidden className={cn("overflow-hidden", cardSurfaceCls)}>
      <div className="flex items-center justify-between border-b border-gray-900/10 bg-gray-900/[0.02] px-6 py-5">
        <div>
          <div className="flex h-6 items-center"><Skeleton className="h-4 w-32" /></div>
          <div className="mt-0.5 flex h-4 items-center"><Skeleton className="h-3 w-56" /></div>
        </div>
        <Skeleton className="h-[22px] w-16" />
      </div>
      <div className="divide-y divide-gray-900/10">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center justify-between gap-4 px-6 py-4">
            <div className="flex min-w-0 items-center gap-4">
              <Skeleton className={cn("shrink-0", tile)} />
              <div className="min-w-0">
                <div className="flex h-5 items-center"><Skeleton className="h-3.5 w-40" /></div>
                <div className="mt-0.5 flex h-4 items-center"><Skeleton className="h-3 w-56" /></div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">{right}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function UsersSkeleton() {
  return (
    <div className="space-y-8" role="status" aria-label="Loading users">
      <UsersCardSkeleton rows={2} tile="size-11" right={<><Skeleton className="h-5 w-14" /><Skeleton className="h-[30px] w-28" /><Skeleton className="size-8" /></>} />
      <UsersCardSkeleton rows={3} tile="size-12" right={<><div className="hidden text-right sm:block"><Skeleton className="ml-auto h-3 w-20" /><Skeleton className="mt-1.5 h-4 w-28" /></div><Skeleton className="h-9 w-28" /><Skeleton className="h-7 w-14 rounded-full" /></>} />
    </div>
  );
}

/** Feeds: the grid of company cards as drawn (four across from 1280px): a 48px logo, the name (up to two lines) and
 *  the board's domain, then its tags at the foot. */
export function FeedsSkeleton({ cards = 8 }: { cards?: number }) {
  return (
    <div role="status" aria-label="Loading feeds" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {Array.from({ length: cards }, (_, i) => (
        <div key={i} className={cn("flex h-full flex-col p-5", cardSurfaceCls)}>
          <div className="flex items-start gap-3.5 pr-14">
            <Skeleton className="size-12 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="flex h-5 items-center"><Skeleton className="h-4 w-32" /></div>
              <div className="mt-0.5 flex h-4 items-center"><Skeleton className="h-3 w-24" /></div>
            </div>
          </div>
          <div className="mt-auto flex items-center gap-1.5 pt-4"><Skeleton className="h-5 w-20" /><Skeleton className="h-5 w-16" /></div>
        </div>
      ))}
    </div>
  );
}

/** A route still loading its code: a page title and a card. */
export function GenericPageSkeleton() {
  return (
    <div className="page-wrapper w-full" role="status" aria-label="Loading">
      <PageHeaderSkeleton />
      <CardSkeleton footer={false}>
        <FieldSkeleton />
        <FieldSkeleton />
        <FieldSkeleton span="sm:col-span-6" />
      </CardSkeleton>
    </div>
  );
}

/** The dashboard (src/views/Home.tsx), section for section and in the same boxes as the real ones (measured against
 *  them, 2026-12-08): the hero (full width under the bar, a window tall: the eyebrow, the two-line heading at the
 *  hero's own type size, the paragraph beside the two buttons, the row of numbers at the bottom), the live map (its
 *  heading, then the map's 82vh box), and "How fast you apply" (its heading and the dark journey panel). No hooks:
 *  the root layout draws it in the server's HTML too. */
export function HomeSkeleton() {
  const bar = "block animate-pulse rounded-sm bg-gray-900/[0.06] motion-reduce:animate-none";
  return (
    <div role="status" aria-label="Loading your dashboard">
      {/* Hero: under the 80px bar as the real one is (-mt-20), full width. */}
      <section className="relative left-1/2 right-1/2 -mx-[50vw] -mt-20 flex min-h-screen w-screen flex-col justify-center overflow-hidden">
        <div className="relative mx-auto w-full max-w-[1400px] px-6 py-32 lg:px-12 lg:py-40">
          <div className="mb-8 flex items-center gap-3"><span className="h-px w-8 bg-gray-900/20" /><span className={cn(bar, "h-4 w-72")} /></div>
          {/* The heading's two lines at its own size (clamp 3rem…10rem, leading 0.9): "Never miss" and "a role". */}
          <div className="mb-12" style={{ fontSize: "clamp(3rem,12vw,10rem)", lineHeight: 0.9 }}>
            <div className="flex h-[0.9em] items-center"><span className={cn(bar, "h-[0.7em] w-[4.8em] max-w-full")} /></div>
            <div className="flex h-[0.9em] items-center"><span className={cn(bar, "h-[0.7em] w-[2.9em] max-w-full")} /></div>
          </div>
          <div className="grid items-end gap-12 lg:grid-cols-2 lg:gap-24">
            <div className="max-w-xl space-y-3">
              <span className={cn(bar, "h-6 w-full")} /><span className={cn(bar, "h-6 w-11/12")} /><span className={cn(bar, "h-6 w-2/3")} />
            </div>
            <div className="flex flex-col items-start gap-4 sm:flex-row">
              <span className={cn(bar, "h-14 w-[10.5rem] rounded-full")} /><span className={cn(bar, "h-14 w-[12.25rem] rounded-full")} />
            </div>
          </div>
        </div>
        {/* The row of numbers at the bottom. */}
        <div className="absolute bottom-12 left-0 right-0 flex gap-16 overflow-hidden px-6 lg:px-12">
          {[28, 36, 20, 32].map((w, i) => (
            <div key={i} className="flex shrink-0 items-baseline gap-4">
              <span className={cn(bar, "h-10 lg:h-12")} style={{ width: `${w * 4}px` }} />
              <span className="space-y-2"><span className={cn(bar, "h-3.5 w-32")} /><span className={cn(bar, "h-3 w-24")} /></span>
            </div>
          ))}
        </div>
      </section>
      {/* Live map: its heading, then the map's box (wide screens only, as the map). */}
      <section className="relative left-1/2 right-1/2 -mx-[50vw] hidden w-screen border-t border-gray-900/10 md:block">
        <div className="mx-auto max-w-[1400px] px-6 pt-24 lg:px-12 lg:pt-32">
          <div className="mb-6 flex items-center gap-3"><span className="h-px w-8 bg-gray-900/20" /><span className={cn(bar, "h-4 w-20")} /></div>
          <span className={cn(bar, "h-10 w-[22rem] max-w-full lg:h-14 lg:w-[34rem]")} />
          <span className={cn(bar, "mt-3 h-10 w-[18rem] max-w-full lg:h-14 lg:w-[28rem]")} />
        </div>
        <div className="mt-10 h-[82vh] min-h-[560px] animate-pulse bg-gray-900/[0.03] motion-reduce:animate-none" />
      </section>
      {/* How fast you apply: its heading and the dark journey panel. */}
      <div className="page-wrapper">
        <span className={cn(bar, "h-8 w-64")} />
        <span className={cn(bar, "mt-2 h-4 w-[30rem] max-w-full")} />
        <div className="mt-6 h-[420px] animate-pulse rounded-3xl bg-[#1a1919]/90 motion-reduce:animate-none" />
      </div>
    </div>
  );
}

/** A signed-in page's frame while the session is restored: the bar, then the page's shape (the dashboard's for `/`). */
export function SignedInSkeleton({ home = false }: { home?: boolean }) {
  return (
    <div className="min-h-screen bg-background">
      <div className="relative z-10 mx-auto flex h-20 max-w-[1400px] items-center justify-between px-6 lg:px-8">
        <Skeleton className="h-7 w-32" />
        <div className="hidden items-center gap-12 md:flex">{[20, 12, 28].map((w, i) => <Skeleton key={i} className="h-4" style={{ width: `${w * 4}px` }} />)}</div>
        <div className="flex items-center gap-4"><Skeleton className="h-4 w-14" /><Skeleton className="h-8 w-24 rounded-full" /></div>
      </div>
      <div className="ramp-container">{home ? <HomeSkeleton /> : <GenericPageSkeleton />}</div>
    </div>
  );
}
