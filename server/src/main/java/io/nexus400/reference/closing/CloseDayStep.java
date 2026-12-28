package io.nexus400.reference.closing;

import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepName;
import io.nexus400.reference.day.BusinessDay;
import io.nexus400.reference.day.BusinessDayStore;
import org.springframework.stereotype.Component;

@Component
class CloseDayStep implements BatchStep {

    private final BusinessDayStore days;

    CloseDayStep(BusinessDayStore days) {
        this.days = days;
    }

    @Override
    public StepName name() {
        return StepName.CLOSE_DAY;
    }

    @Override
    public Tally run(BatchContext context, Part part) {
        days.lockForChange();
        days.changeState(BusinessDay.State.CLOSED);
        return new Tally(1, 0);
    }
}
