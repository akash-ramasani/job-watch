import { CardSkeleton, FieldSkeleton, GroupSkeleton, ListCardSkeleton, PageHeaderSkeleton, RowSkeleton, Skeleton, YesNoSkeleton, cardSurfaceCls, cn } from "../kit";

// Each page's loading skeleton, laid out as the page is (its cards, fields and rows, in its order and widths), so
// the page keeps its shape while its data arrives.

/** Profile: personal information, work authorization, application defaults, education, self-identification. */
export function ProfileSkeleton() {
  return (
    <div className="page-wrapper" role="status" aria-label="Loading your profile">
      <PageHeaderSkeleton />
      <div className="space-y-6">
        <CardSkeleton>
          <FieldSkeleton span="sm:col-span-2" label="w-20" />
          <FieldSkeleton span="sm:col-span-2" label="w-28" />
          <FieldSkeleton span="sm:col-span-2" label="w-20" />
          <FieldSkeleton label="w-28" />
          <FieldSkeleton label="w-24" />
          <FieldSkeleton span="sm:col-span-6" label="w-32" />
          <FieldSkeleton span="sm:col-span-6" label="w-32" />
          <FieldSkeleton span="sm:col-span-2" label="w-12" />
          <FieldSkeleton span="sm:col-span-2" label="w-14" />
          <FieldSkeleton span="sm:col-span-2" label="w-20" />
        </CardSkeleton>
        <CardSkeleton>
          <FieldSkeleton label="w-24" />
          <FieldSkeleton label="w-32" />
          <FieldSkeleton label="w-36" />
          <FieldSkeleton label="w-36" />
          <YesNoSkeleton rows={2} />
        </CardSkeleton>
        <CardSkeleton>
          <FieldSkeleton span="sm:col-span-2" label="w-24" />
          <FieldSkeleton span="sm:col-span-2" label="w-24" />
          <FieldSkeleton span="sm:col-span-2" label="w-32" />
          <FieldSkeleton label="w-40" />
          <FieldSkeleton label="w-28" />
          <FieldSkeleton label="w-36" />
          <FieldSkeleton label="w-32" />
          <GroupSkeleton />
          <YesNoSkeleton rows={4} />
        </CardSkeleton>
        <CardSkeleton>
          <div className="col-span-full flex items-center justify-between">
            <div><Skeleton className="h-5 w-24" /><Skeleton className="mt-2 h-4 w-28" /></div>
            <Skeleton className="h-5 w-24" />
          </div>
          <FieldSkeleton span="sm:col-span-6" label="w-24" />
          <FieldSkeleton label="w-20" />
          <FieldSkeleton label="w-20" />
        </CardSkeleton>
        <CardSkeleton>
          <FieldSkeleton label="w-32" />
          <FieldSkeleton label="w-24" />
          <FieldSkeleton label="w-32" />
          <FieldSkeleton label="w-20" />
          <FieldSkeleton label="w-24" />
        </CardSkeleton>
      </div>
    </div>
  );
}

/** Users: the invite codes card and the registered users card. */
export function UsersSkeleton() {
  return (
    <div className="space-y-8" role="status" aria-label="Loading users">
      <ListCardSkeleton rows={2} tile="size-11" right={2} />
      <ListCardSkeleton rows={3} tile="size-12" right={2} />
    </div>
  );
}

/** Feeds: the summary tiles, then the grid of company cards. */
export function FeedsSkeleton({ cards = 9 }: { cards?: number }) {
  return (
    <div role="status" aria-label="Loading feeds" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: cards }, (_, i) => (
        <div key={i} className={cn("flex flex-col items-center p-4", cardSurfaceCls)}>
          <Skeleton className="size-12" />
          <Skeleton className="mt-3 h-4 w-32" />
          <Skeleton className="mt-2 h-3 w-24" />
          <div className="mt-4 flex gap-2"><Skeleton className="h-6 w-16" /><Skeleton className="h-6 w-16" /></div>
        </div>
      ))}
    </div>
  );
}

/** History: the chart panel, then the list of runs. */
export function HistorySkeleton() {
  return (
    <div role="status" aria-label="Loading history" className="space-y-6">
      <div className={cn("p-6", cardSurfaceCls)}>
        <Skeleton className="h-5 w-40" />
        <Skeleton className="mt-6 h-56 w-full" />
      </div>
      <div className={cn("overflow-hidden", cardSurfaceCls)}>
        {Array.from({ length: 6 }, (_, i) => <div key={i} className="border-b border-gray-900/10 last:border-b-0"><RowSkeleton tile="size-10" right={1} /></div>)}
      </div>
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
