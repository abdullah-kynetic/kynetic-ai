import PageContainer from '@/components/layout/page-container';
export default function Loading() {
  return (
    <PageContainer pageTitle='Referral requests'>
      <p role='status' aria-busy='true'>
        Loading referral requests…
      </p>
    </PageContainer>
  );
}
