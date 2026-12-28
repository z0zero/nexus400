package io.nexus400.reference.closing;

import io.nexus400.reference.batch.BatchContext;
import io.nexus400.reference.batch.BatchStep;
import io.nexus400.reference.batch.StepName;
import io.nexus400.reference.day.BusinessDay;
import io.nexus400.reference.day.BusinessDayStore;
import org.springframework.stereotype.Component;

@Component
class OpenDayStep implements BatchStep {

    private final BusinessDayStore days;

    OpenDayStep(BusinessDayStore days) {
        this.days = days;
    }

    @Override
    public StepName name() {
        return StepName.OPEN_DAY;
    }

    @Override
    public Tally run(BatchContext context, Part part) {
        days.lockForChange();
        days.changeState(BusinessDay.State.OPEN);
        return new Tally(1, 0);
    }
}
