"use client";
import { Mark, Node, mergeAttributes } from "@tiptap/core";

const attr = (name: string, data: string) => ({
  [name]: {
    default: null,
    parseHTML: (el: HTMLElement) => el.getAttribute(data),
    renderHTML: (a: Record<string, unknown>) => (a[name] ? { [data]: a[name] } : {}),
  },
});

export const MentionNode = Node.create({
  name: "mention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,
  addAttributes() {
    return { ...attr("email", "data-email"), ...attr("label", "data-label"), ...attr("mid", "data-mid") };
  },
  parseHTML() {
    return [{ tag: "span[data-mention]" }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-mention": "", class: "mention" }), `@${node.attrs.label || node.attrs.email || ""}`];
  },
  renderText({ node }) {
    return `@${node.attrs.label || ""}`;
  },
});

export const CommentMark = Mark.create({
  name: "comment",
  inclusive: false,
  addAttributes() {
    return { ...attr("comment", "data-comment"), ...attr("message", "data-message") };
  },
  parseHTML() {
    return [{ tag: "span[data-comment]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { class: "commented" }), 0];
  },
});
