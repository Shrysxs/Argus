import { Skeleton } from "@workspace/ui/components/skeleton";
import { PageContainer, PageHeader } from "@/components/page-header";

export function PageLoading({ title }: { title: string }) {
  return (
    <PageContainer>
      <PageHeader title={title} />
      <div role="status" className="space-y-3">
        <span className="sr-only">Loading {title}</span>
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    </PageContainer>
  );
}
