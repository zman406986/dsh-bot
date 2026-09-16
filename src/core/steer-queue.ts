




export interface SteerQueue {
  
  park(workerId: string, message: string): void;
  
  pop(workerId: string): string | undefined;
  
  clear(workerId: string): void;
  
  peek(workerId: string): string | undefined;
}

export function createSteerQueue(): SteerQueue {
  const slots = new Map<string, string>();

  return {
    park(workerId: string, message: string): void {
      slots.set(workerId, message);
    },

    pop(workerId: string): string | undefined {
      const message = slots.get(workerId);
      if (message !== undefined) {
        slots.delete(workerId);
      }
      return message;
    },

    clear(workerId: string): void {
      slots.delete(workerId);
    },

    peek(workerId: string): string | undefined {
      return slots.get(workerId);
    },
  };
}





export function wrapParentCorrection(message: string): string {
  return [
    "[Parent correction]",
    "The following message is a correction from your parent.",
    "Fold it into the work you have already done and continue from where you are — do not restart.",
    "",
    message,
  ].join("\n");
}
