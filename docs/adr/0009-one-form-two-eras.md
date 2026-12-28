# 0009. One form, two eras

Status: accepted

## Context

The usual demonstration of modernization shows a green screen next to an unrelated web page. The reader learns nothing about what stayed the same.

## Decision

A transaction is one draft with one set of fields. F9 switches between the web form and a 24 by 80 terminal view, and the content, position and function keys carry over. The visual design comes from the bank's paper: a ruled sheet with a stub, green-bar rows and a docked message line. The supplied pictures were used as direction, not as a template.

## Consequences

- Function keys work in both views and have visible buttons.
- The browser terminal is a simulation of the style. The native 5250 programs have their own display files in `native/ibmi/qddssrc`.
