import type { Course, Seller } from "~/types/api";

export function useSellers() {
  const sellers = useState<Seller[]>("sellers", () => []);
  const loaded = useState<boolean>("sellers-loaded", () => false);
  const api = useApi();

  async function refresh(): Promise<Seller[]> {
    sellers.value = await api.get<Seller[]>("/api/sellers");
    loaded.value = true;
    return sellers.value;
  }

  async function ensure(): Promise<Seller[]> {
    if (!loaded.value) await refresh();
    return sellers.value;
  }

  function upsert(seller: Seller) {
    const index = sellers.value.findIndex((item) => item.id === seller.id);
    if (index === -1) {
      sellers.value = [...sellers.value, seller];
      return;
    }
    const previous = sellers.value[index]!;
    const next = [...sellers.value];
    next[index] = { ...seller, courseCount: seller.courseCount ?? previous.courseCount };
    sellers.value = next;
  }

  async function create(name: string): Promise<Seller> {
    const seller = await api.post<Seller>("/api/sellers", { name });
    upsert(seller);
    return seller;
  }

  return { sellers, loaded, refresh, ensure, upsert, create };
}

export function useSellerCourses() {
  const bySeller = useState<Record<string, Course[]>>("seller-courses", () => ({}));
  const api = useApi();

  async function load(sellerId: string, options: { silent?: boolean } = {}): Promise<Course[]> {
    const courses = await api.get<Course[]>(`/api/sellers/${sellerId}/courses`, options);
    bySeller.value = { ...bySeller.value, [sellerId]: courses };
    return courses;
  }

  return { bySeller, load };
}

export function useActiveSeller() {
  return useState<string | null>("active-seller", () => null);
}
