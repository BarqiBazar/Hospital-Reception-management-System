import { UnifiedCollectionForm } from "@/features/feecollection/components/UnifiedCollectionForm";

// One unified collection desk (no tabs) — the collection type is chosen inside the form and limited
// to the user's Collection Access. Printing happens in a modal; Done records the collection as received.
const CollectionsPage = () => <UnifiedCollectionForm />;

export default CollectionsPage;
