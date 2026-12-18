import { describe, expect, it } from "vitest";
import { selectRecommendations } from "@/lib/orderEmailExtras";
const P = (id, extra={}) => ({ id, title: id, price: 100, status: "active", ...extra });
describe("selectRecommendations", () => {
  it("prefers chosen, excludes ordered and out-of-stock", () => {
    const r = selectRecommendations([P("a",{showInOrderEmail:true}),P("b",{showInOrderEmail:true}),P("c",{showInOrderEmail:true,stock:0})],[{id:"a"}]);
    expect(r.map(p=>p.id)).toEqual(["b"]);
  });
  it("falls back to 6 same-category first, never ordered", () => {
    const products=[P("o",{category:"x"}),...Array.from({length:4},(_,i)=>P("x"+i,{category:"x"})),...Array.from({length:4},(_,i)=>P("y"+i,{category:"y"}))];
    const r=selectRecommendations(products,[{id:"o",category:"x"}],{random:()=>0.5});
    expect(r).toHaveLength(6); expect(r.map(p=>p.id)).not.toContain("o");
    expect(r.slice(0,4).every(p=>p.category==="x")).toBe(true);
  });
  it("recovers ordered category from the pool when line items lack it", () => {
    const products=[P("o",{category:"x"}),...Array.from({length:4},(_,i)=>P("x"+i,{category:"x"})),...Array.from({length:4},(_,i)=>P("y"+i,{category:"y"}))];
    const r=selectRecommendations(products,[{productId:"o"}],{random:()=>0.5});
    expect(r).toHaveLength(6); expect(r.map(p=>p.id)).not.toContain("o");
    expect(r.slice(0,4).every(p=>p.category==="x")).toBe(true);
  });
});
