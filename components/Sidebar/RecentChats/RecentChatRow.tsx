import { memo, type ComponentProps } from "react";
import { motion } from "framer-motion";
import ChatItem from "./ChatItem";

type RecentChatRowProps = ComponentProps<typeof ChatItem> & {
  /** Changes only when rows may have moved, so nothing else is measured. */
  layoutDependency: unknown;
};

const RecentChatRow = ({
  layoutDependency,
  ...itemProps
}: RecentChatRowProps) => (
  <motion.div
    layout="position"
    layoutDependency={layoutDependency}
    initial={{ opacity: 0, y: -8 }}
    animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0, y: -8 }}
    transition={{
      type: "spring",
      stiffness: 500,
      damping: 30,
      mass: 0.5,
    }}
  >
    <ChatItem {...itemProps} />
  </motion.div>
);

export default memo(RecentChatRow);
